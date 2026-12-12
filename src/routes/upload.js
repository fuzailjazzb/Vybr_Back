const express = require('express');
const multer = require('multer');
const { v2: cloudinary } = require('cloudinary');
const auth = require('../middleware/auth');

const router = express.Router();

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

function uploadToCloudinary(buffer, resourceType) {
  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      {
        folder: 'vybr',
        resource_type: resourceType,
      },
      (error, result) => {
        if (error) return reject(error);
        return resolve(result);
      }
    );
    stream.end(buffer);
  });
}

// POST /api/upload
router.post('/', auth, upload.single('file'), async (req, res, next) => {
  try {
    if (!req.file) {
      return res.status(400).json({ message: 'Media file is required' });
    }

    const mime = String(req.file.mimetype || '').toLowerCase();
    const isVideo = mime.startsWith('video/');
    const resourceType = isVideo ? 'video' : 'image';

    const result = await uploadToCloudinary(req.file.buffer, resourceType);

    console.info('[CLOUDINARY] Media uploaded', {
      userId: String(req.user._id),
      resourceType,
      publicId: result.public_id,
      url: result.secure_url,
      time: new Date().toISOString(),
    });

    return res.status(201).json({
      url: result.secure_url,
      publicId: result.public_id,
      mediaType: isVideo ? 'video' : 'image',
      width: result.width,
      height: result.height,
    });
  } catch (err) {
    console.error('[CLOUDINARY] Upload failed', {
      userId: req.user?._id ? String(req.user._id) : undefined,
      message: err.message,
      time: new Date().toISOString(),
    });
    return next(err);
  }
});

module.exports = router;