const multler = require("multer");
const { CloudinaryStorage } = require("multer-storage-cloudinary");
const cloudinary = require("../config/cloudinary.js");

const storage = new CloudinaryStorage({
    cloudinary: cloudinary,
    params: {
        folder: "movie_posters",
        allowed_formats: ["jpg", "png", "jpeg", "webp"],
    },
});

const upload = multler({ storage: storage });

module.exports = upload;
