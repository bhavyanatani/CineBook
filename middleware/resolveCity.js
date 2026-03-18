const axios = require("axios");

const resolveCity = async (req, res, next) => {
  try {
    const body = req.body || {};
    const query = req.query || {};
    const city = body.city || query.city;
    const lat = body.lat || query.lat;
    const lng = body.lng || query.lng;

    // Case 1: user entered city manually
    if (city) {
      req.cityName = city.trim();
      return next();
    }

    // Case 2: user used current location
    if (lat && lng) {
      const response = await axios.get(
        `https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}`
      );

      const address = response.data.address;

      const cityName =
        address.city || address.town || address.village || address.county;

      if (!cityName) {
        return res.status(400).json({
          success: false,
          message: "City not found from location"
        });
      }

      req.cityName = cityName;
      return next();
    }

    return res.status(400).json({
      success: false,
      message: "Please provide either city OR lat/lng"
    });

  } catch (err) {
    return res.status(500).json({
      success: false,
      message: "Failed to resolve city",
      error: err.message
    });
  }
};

module.exports = resolveCity;
