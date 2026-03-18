const express = require("express");
const router = express.Router();
const { query } = require("../../db");
const resolveCity = require("../../middleware/resolveCity");

// Get all movies in a city
router.get("/", resolveCity, async (req, res) => {
  const city = req.cityName;

  try {
    const { rows } = await query(
      `SELECT m.*, ARRAY_AGG(DISTINCT g.name) AS genres, ARRAY_AGG(DISTINCT l.name) AS languages
            FROM movies m
            JOIN movie_city mc ON m.id = mc.movie_id
            JOIN cities c ON mc.city_id = c.id
            LEFT JOIN movie_genre mg ON m.id = mg.movie_id
            LEFT JOIN genres g ON mg.genre_id = g.id
            LEFT JOIN movie_language ml ON m.id = ml.movie_id
            LEFT JOIN languages l ON ml.language_id = l.id
            WHERE c.name = $1
                AND m.is_active = true
                AND c.is_active = true
            GROUP BY m.id
            ORDER BY m.release_date DESC`,
      [city]
    );
    return res.status(200).json({
      success: true,
      data: rows
    });
  } catch (error) {
    console.error("Error fetching movies:", error);
    return res.status(500).json({
      success: false,
      message: "Internal Server Error"
    });
  }
});

// Trending movies
router.get("/trending", resolveCity, async (req, res) => {
  const city = req.cityName;
  try {
    const { rows } = await query(
      `SELECT DISTINCT m.id, m.title
            FROM movies m
            JOIN movie_city mc ON m.id = mc.movie_id
            JOIN cities c ON mc.city_id = c.id
            WHERE m.is_active = true
            AND c.name = $1
            AND c.is_active = true
            ORDER BY m.id DESC
            LIMIT 7
            `,
      [city]
    );
    return res.status(200).json({
      success: true,
      data: rows
    });
  } catch (error) {
    console.error("Error fetching trending movies:", error);
    return res.status(500).json({
      success: false,
      message: "Internal Server Error"
    });
  }
});

// Get movie by search
router.get("/search", resolveCity, async (req, res) => {
  const { q } = req.query;
  const city = req.cityName;
  if (!q || q.length < 1) {
    return res.status(200).json({
      success: true,
      data: []
    });
  }
  try {
    const searchTerm = `%${q}%`;

    const { rows } = await query(
      `SELECT m.id, m.title
            FROM movies m
            JOIN movie_city mc ON mc.movie_id = m.id
            JOIN cities c ON mc.city_id = c.id
            WHERE c.name = $1
            AND m.title ILIKE $2
            AND m.is_active = true
            AND c.is_active = true
            ORDER BY m.release_date DESC
            LIMIT 7`,
      [city, searchTerm]
    );
    return res.status(200).json({
      success: true,
      data: rows
    });
  } catch (error) {
    console.error("Error fetching movie by search:", error);
    return res.status(500).json({
      success: false,
      message: "Internal Server Error"
    });
  }
});

// Filter language or genre
router.get("/filter", resolveCity, async (req, res) => {
  const { language, genre } = req.query;
  const city = req.cityName;
  try {
    let values = [city];
    let idx = 1;

    let languageCondition = "";
    let genreCondition = "";

    if (language) {
      languageCondition = `AND l.name = $${++idx}`;
      values.push(language);
    }

    if (genre) {
      genreCondition = `AND g.name = $${++idx}`;
      values.push(genre);
    }

    const { rows } = await query(
      `SELECT m.id, m.title, ARRAY_AGG(DISTINCT l.name) AS languages, ARRAY_AGG(DISTINCT g.name) AS genres
            FROM movies m
            JOIN movie_city mc ON mc.movie_id = m.id
            JOIN cities c ON c.id = mc.city_id
            LEFT JOIN movie_language ml ON ml.movie_id = m.id
            LEFT JOIN languages l ON l.id = ml.language_id
            LEFT JOIN movie_genre mg ON mg.movie_id = m.id
            LEFT JOIN genres g ON g.id = mg.genre_id
            WHERE c.name = $1
                AND m.is_active = true
                AND c.is_active = true
                ${languageCondition}
                ${genreCondition}
            GROUP BY m.id
            ORDER BY m.release_date DESC`,
      values
    );
    return res.status(200).json({
      success: true,
      data: rows
    });
  } catch (error) {
    console.error("Error fetching movie by filter:", error);
    return res.status(500).json({
      success: false,
      message: "Internal Server Error"
    });
  }
});

// Get movie languages in a city
router.get("/:id/languages", resolveCity, async (req, res) => {
  const { id } = req.params;
  const city = req.cityName;
  if (!Number.isInteger(Number(id))) {
    return res.status(400).json({
      success: false,
      message: "Invalid movie id"
    });
  }

  try {
    const { rows } = await query(
      `SELECT DISTINCT l.id, l.name
            FROM shows s
            JOIN languages l ON s.language_id = l.id
            JOIN screens sc ON s.screen_id = sc.id
            JOIN theaters t ON sc.theater_id = t.id
            JOIN cities c ON t.city_id = c.id
            WHERE c.name = $1
            AND s.movie_id = $2
            AND c.is_active = true
            AND s.status = 'SCHEDULED'
            AND t.status = 'APPROVED'
            ORDER BY l.name ASC`,
      [city, id]
    );
    return res.status(200).json({
      success: true,
      data: rows
    });
  } catch (error) {
    console.error("Error fetching movie languages:", error);
    return res.status(500).json({
      success: false,
      message: "Internal Server Error"
    });
  }
});

// Get a movie by id
router.get("/:id", async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid movie id"
      });
    }
    const { rows } = await query(
      `SELECT m.*, ARRAY_AGG(DISTINCT g.name) AS genres, ARRAY_AGG(DISTINCT l.name) AS languages
            FROM movies m
            LEFT JOIN movie_genre mg ON m.id = mg.movie_id
            LEFT JOIN genres g ON mg.genre_id = g.id
            LEFT JOIN movie_language ml ON m.id = ml.movie_id
            LEFT JOIN languages l ON ml.language_id = l.id
            WHERE m.id = $1
            GROUP BY m.id`,
      [id]
    );

    if (rows.length === 0) {
      return res.status(404).json({
        success: false,
        message: "Movie not found"
      });
    }

    return res.status(200).json({
      success: true,
      data: rows[0]
    });
  } catch (error) {
    console.error("Error fetching movie:", error);
    return res.status(500).json({
      success: false,
      message: "Internal Server Error"
    });
  }
});

module.exports = router;
