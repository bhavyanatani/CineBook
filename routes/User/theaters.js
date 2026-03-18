const express = require("express");
const router = express.Router();
const { query } = require("../../db");
const resolveCity = require("../../middleware/resolveCity");

// Get all theaters for a movie in a city for a language
router.get("/:id", resolveCity, async (req, res) => {
    const movieId = Number(req.params.id);
    const { language } = req.query;
    const city = req.cityName;

    if (!Number.isInteger(movieId)) {
        return res.status(400).json({
            success: false,
            message: "Invalid movie ID"
        });
    }

    if (!language) {
        return res.status(400).json({
            success: false,
            message: "Language is required"
        });
    }

    try {
        const { rows } = await query(
            `SELECT DISTINCT
                t.id,
                t.name,
                t.address
            FROM shows s
            JOIN screens sc ON s.screen_id = sc.id
            JOIN theaters t ON sc.theater_id = t.id
            JOIN cities c ON t.city_id = c.id
            JOIN languages l ON s.language_id = l.id
            WHERE s.movie_id = $1
               AND c.name = $2
               AND l.name = $3
               AND c.is_active = true
               AND s.status = 'SCHEDULED'
               AND t.status = 'APPROVED'
            ORDER BY t.name`,
            [movieId, city, language]
        );
        return res.status(200).json({
            success: true,
            data: rows
        });
    } catch (error) {
        console.error("Error fetching theaters:", error);
        return res.status(500).json({
            success: false,
            message: "Internal Server Error"
        });
    }
});

// Get all the shows of a movie in a theater
// Actually the query filters by movie_id ($1) and returns theater info.
router.get("/:id/shows", resolveCity, async (req, res) => {
    const movieId = Number(req.params.id);
    const { language, date } = req.query;
    const city = req.cityName;

    if (!Number.isInteger(movieId)) {
        return res.status(400).json({
            success: false,
            message: "Invalid movie ID"
        });
    }

    if (!language || !date) {
        return res.status(400).json({
            success: false,
            message: "Language and date are required"
        });
    }

    try {
        const { rows } = await query(
            `SELECT 
                s.id AS show_id, 
                s.show_time, 
                s.price_regular, 
                s.price_premium, 
                s.price_recliner, 
                t.id AS theater_id, 
                t.name AS theater_name, 
                sc.name AS screen_name
            FROM shows s
            JOIN screens sc ON s.screen_id = sc.id
            JOIN theaters t ON sc.theater_id = t.id
            JOIN cities c ON t.city_id = c.id
            JOIN languages l ON s.language_id = l.id
            WHERE s.movie_id = $1
              AND c.name = $2
              AND l.name = $3
              AND s.show_time >= $4
              AND s.show_time < $4::timestamp + INTERVAL '1 day'
              AND s.is_active = true
              AND s.show_time > NOW() + INTERVAL '10 minutes'
              AND s.status = 'SCHEDULED'
              AND t.status = 'APPROVED'
              AND c.is_active = true
            ORDER BY t.name, s.show_time`,
            [movieId, city, language, date]
        );
        return res.status(200).json({
            success: true,
            data: rows
        });
    } catch (error) {
        console.error("Error fetching shows:", error);
        return res.status(500).json({
            success: false,
            message: "Internal Server Error"
        });
    }
});

module.exports = router;
