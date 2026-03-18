const express = require("express");
const router = express.Router();
const { query } = require("../../db");

// Get all cities
router.get("/", async (req, res) => {
    try {
        const { rows } = await query(
            `SELECT * 
            FROM cities
            WHERE is_active = true
            ORDER BY name`
        );
        res.status(200).json({
            success: true,
            data: rows
        });
    } catch (error) {
        console.error("Error fetching cities:", error);
        return res.status(500).json({
            success: false,
            message: "Internal Server Error"
        });
    }
});

module.exports = router;

