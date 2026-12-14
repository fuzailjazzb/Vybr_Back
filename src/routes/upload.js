const express = require('express');
const path = require('path');
const multer = require('multer');
const { v2: cloudinary } = require('cloudinary');
const auth = require('../middleware/auth');

const router = express.Router();

const cloudinaryEnv = {
  cloudNameSet: Boolean(process.env.CLOUDINARY_CLOUD_NAME),
  apiKeySet: Boolean(process.env.CLOUDINARY_API_KEY),
  apiSecretSet: Boolean(process.env.CLOUDINARY_API_SECRET),
};

if (
  !cloudinaryEnv.cloudNameSet ||
  !cloudinaryEnv.apiKeySet ||
  !cloudinaryEnv.apiSecretSet
) {
  console.warn('[UPLOAD][CONFIG_WARNING] Missing Cloudinary .env variables', {
    timestamp: new Date().toISOString(),
    ...cloudinaryEnv,
  });
}

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
});

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 150 * 1024 * 1024, // 150 MB
  },
});

function runSingleFileUpload(req, res) {
  return new Promise((resolve, reject) => {
    upload.single('file')(req, res, (err) => {
      if (err) return reject(err);
      return resolve();
    });
  });
}

function inspectIncomingFile(file) {
  if (!file) {
    return {
      received: false,
      fieldName: null,
      originalName: null,
      fileFormat: 'none',
      mimeType: 'none',
      sizeBytes: 0,
      sizeMB: '0.00',
      hasBuffer: false,
      bufferLength: 0,
    };
  }

  const originalName = file.originalname || 'unnamed';
  const ext = path.extname(originalName).replace(/^\./, '').toLowerCase();
  const mimeType = String(file.mimetype || 'application/octet-stream').toLowerCase();
  const mimeSub = mimeType.split('/')[1] || 'unknown';
  const fileFormat = ext || mimeSub;
  const sizeBytes = Number(file.size) || (file.buffer ? file.buffer.length : 0);
  const sizeMB = (sizeBytes / (1024 * 1024)).toFixed(2);

  return {
    received: true,
    fieldName: file.fieldname || 'file',
    originalName,
    fileFormat,
    mimeType,
    sizeBytes,
    sizeMB,
    hasBuffer: Boolean(file.buffer),
    bufferLength: file.buffer ? file.buffer.length : 0,
  };
}

function logUploadProblem(stage, req, errOrInfo, statusCode = 500, fileMeta = null) {
  const isError = errOrInfo instanceof Error;
  const isObj = errOrInfo && typeof errOrInfo === 'object';

  const resolvedMessage = isError
    ? errOrInfo.message
    : isObj
    ? errOrInfo.message || errOrInfo.error?.message || JSON.stringify(errOrInfo)
    : String(errOrInfo);

  const resolvedHttpCode = isObj
    ? errOrInfo.http_code || errOrInfo.statusCode || errOrInfo.status || statusCode
    : statusCode;

  console.error(`[UPLOAD][PROBLEM][${stage}]`, {
    timestamp: new Date().toISOString(),
    method: req.method,
    originalUrl: req.originalUrl,
    statusCode: resolvedHttpCode,
    userId: req.user?._id ? String(req.user._id) : 'unauthenticated',
    problem: resolvedMessage,
    errorName: isError
      ? errOrInfo.name
      : isObj && errOrInfo.name
      ? errOrInfo.name
      : 'UploadError',
    errorCode: isObj && errOrInfo.code ? errOrInfo.code : undefined,
    fileMeta,
    stack: isError ? errOrInfo.stack : undefined,
  });
}

function uploadToCloudinary(buffer, options = {}) {
  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      {
        folder: 'vybr',
        resource_type: options.resourceType || 'auto',
      },
      (error, result) => {
        if (error) return reject(error);
        return resolve(result);
      }
    );

    stream.on('error', (streamErr) => {
      reject(streamErr);
    });

    stream.end(buffer);
  });
}

// POST /api/upload
router.post('/', auth, async (req, res, next) => {
  const startedAt = Date.now();
  try {
    console.log('[UPLOAD][API_HIT] POST /api/upload', {
      timestamp: new Date().toISOString(),
      userId: String(req.user._id),
      contentTypeHeader: req.headers['content-type'] || 'none',
      contentLengthHeader: req.headers['content-length'] || 'none',
      hasBodyBase64: Boolean(
        req.body && typeof req.body.base64 === 'string' && req.body.base64.trim()
      ),
    });

    await runSingleFileUpload(req, res);

    const fileMeta = inspectIncomingFile(req.file);

    console.log('[UPLOAD][FILE_INFO] Incoming file inspected', {
      timestamp: new Date().toISOString(),
      userId: String(req.user._id),
      ...fileMeta,
    });

    let uploadBuffer = req.file?.buffer;
    let effectiveMime = fileMeta.mimeType;
    let effectiveFormat = fileMeta.fileFormat;
    let sourceMode = 'multipart-file';

    if (
      (!uploadBuffer || uploadBuffer.length === 0) &&
      typeof req.body?.base64 === 'string' &&
      req.body.base64.trim()
    ) {
      const rawBase64 = req.body.base64.trim();
      const dataUrlMatch = rawBase64.match(/^data:([^;]+);base64,(.+)$/s);
      const base64Payload = dataUrlMatch ? dataUrlMatch[2] : rawBase64;
      const inferredMime =
        (dataUrlMatch && dataUrlMatch[1]) || req.body?.mimeType || 'image/jpeg';

      uploadBuffer = Buffer.from(base64Payload, 'base64');
      effectiveMime = String(inferredMime).toLowerCase();
      effectiveFormat = effectiveMime.split('/')[1] || 'jpg';
      sourceMode = 'base64-json';

      console.log('[UPLOAD][BASE64_FALLBACK] Built buffer from req.body.base64', {
        timestamp: new Date().toISOString(),
        userId: String(req.user._id),
        mimeType: effectiveMime,
        fileFormat: effectiveFormat,
        bufferBytes: uploadBuffer.length,
        sizeMB: (uploadBuffer.length / (1024 * 1024)).toFixed(2),
      });
    }

    if (!uploadBuffer || uploadBuffer.length === 0) {
      logUploadProblem(
        'MISSING_FILE_OR_BUFFER',
        req,
        'Neither multipart file nor base64 media payload was received',
        400,
        fileMeta
      );
      return res.status(400).json({ message: 'Media file is required' });
    }

    if (
      !cloudinaryEnv.cloudNameSet ||
      !cloudinaryEnv.apiKeySet ||
      !cloudinaryEnv.apiSecretSet
    ) {
      logUploadProblem(
        'CLOUDINARY_ENV_MISSING',
        req,
        'CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, or CLOUDINARY_API_SECRET not set',
        500,
        fileMeta
      );
      return res.status(500).json({
        message: 'Server Cloudinary configuration is incomplete',
      });
    }

    const isVideo =
      effectiveMime.startsWith('video/') ||
      /^(mp4|mov|m4v|webm|3gp|avi|mkv)$/i.test(effectiveFormat);
    const resourceType = isVideo ? 'video' : 'image';

    console.log('[UPLOAD][CLOUDINARY_START] Sending buffer to Cloudinary', {
      timestamp: new Date().toISOString(),
      userId: String(req.user._id),
      sourceMode,
      resourceType,
      fileFormat: effectiveFormat,
      mimeType: effectiveMime,
      sizeMB: (uploadBuffer.length / (1024 * 1024)).toFixed(2),
    });

    const result = await uploadToCloudinary(uploadBuffer, { resourceType });
    const elapsedMs = Date.now() - startedAt;

    console.log('[UPLOAD][SUCCESS] Uploaded to Cloudinary', {
      timestamp: new Date().toISOString(),
      userId: String(req.user._id),
      sourceMode,
      durationMs: elapsedMs,
      resourceType,
      fileFormat: effectiveFormat,
      mimeType: effectiveMime,
      sizeMB: (uploadBuffer.length / (1024 * 1024)).toFixed(2),
      publicId: result.public_id,
      format: result.format || effectiveFormat,
      width: result.width || null,
      height: result.height || null,
      durationSec: result.duration || null,
      url: result.secure_url,
    });

    return res.status(201).json({
      url: result.secure_url,
      publicId: result.public_id,
      mediaType: isVideo ? 'video' : 'image',
      format: result.format || effectiveFormat,
      width: result.width,
      height: result.height,
    });
  } catch (err) {
    const fileMeta = inspectIncomingFile(req?.file);
    if (err instanceof multer.MulterError) {
      const status = err.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
      logUploadProblem('MULTER_ERROR', req, err, status, fileMeta);
      return res.status(status).json({
        message:
          err.code === 'LIMIT_FILE_SIZE'
            ? 'File size exceeds 150MB limit'
            : `Upload failed: ${err.message}`,
      });
    }

    logUploadProblem('UNHANDLED_UPLOAD_ERROR', req, err, 500, fileMeta);
    return next(err);
  }
});

module.exports = router;