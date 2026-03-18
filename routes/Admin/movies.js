const express = require("express");
const router = express.Router();
const { pool } = require("../../db");
const authenticate = require("../../middleware/authentication");
const authorizeRoles = require("../../middleware/authorizeRoles");
const isActive = require("../../middleware/isActive");
const upload = require("../../middleware/upload.js")
// get all movies
router.get("/", authenticate, authorizeRoles("ADMIN"), isActive, async (req, res) => {
  try {
    const result = await pool.query(`SELECT * FROM movies WHERE is_active = true`);
    return res.json({
      success: true,
      data: result.rows
    });
  } catch (error) {
    console.error(error);
    return res.status(500).json({
      success: false,
      message: "Internal server error"
    });
  }
});

// add a movie
router.post("/", authenticate, authorizeRoles("ADMIN"), isActive,upload.single("poster"), async (req, res) => {
  try {
    const { title, duration, release_date, description } = req.body;
    if (!title || !duration || !release_date || !description) {
      return res.status(400).json({
        success: false,
        message: "All fields are required"
      });
    }
    const poster_url = req.file.path;
    const poster_url_id = req.file.filename;
    const { rows } = await pool.query(`
            INSERT INTO movies(title,duration,release_date,poster_url,poster_url_id,description)
            VALUES($1,$2,$3,$4,$5,$6)
            RETURNING *`, [title, duration, release_date, poster_url, poster_url_id, description]);
    return res.status(201).json({
      success: true,
      message: "Movie added successfully",
      data: rows[0]
    });
  } catch (error) {
    console.error(error);
    return res.status(500).json({
      success: false,
      message: "Internal server error"
    });
  }
});

// get a movie detail
router.get("/:id", authenticate, authorizeRoles("ADMIN"), isActive, async (req, res) => {
  const { id } = req.params;
  if (!Number.isInteger(Number(id))) {
    return res.status(400).json({
      success: false,
      message: "Invalid movie ID"
    });
  }
  try {
    const { rows } = await pool.query(`
            SELECT * FROM movies
            WHERE id = $1`, [id]);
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
    console.error(error);
    return res.status(500).json({
      success: false,
      message: "Internal server error"
    });
  }
});

// update a movie
router.patch("/:id", authenticate, authorizeRoles("ADMIN"), isActive, upload.single("poster"), async (req, res) => {
    const { id } = req.params;

    if (!Number.isInteger(Number(id))) {
      return res.status(400).json({
        success: false,
        message: "Invalid movie id",
      });
    }

    try {
      // 1. Get old movie data (for old poster delete)
      const oldMovie = await pool.query(
        "SELECT poster_public_id FROM movies WHERE id = $1",
        [id]
      );

      if (oldMovie.rows.length === 0) {
        return res.status(404).json({
          success: false,
          message: "Movie not found",
        });
      }

      const allowedFields = [
        "title",
        "duration",
        "release_date",
        "description",
        "is_active",
      ];

      const updates = [];
      const values = [];
      let idx = 1;

      // 2. Update normal fields
      for (const field of allowedFields) {
        if (req.body[field] !== undefined) {
          updates.push(`${field} = $${idx}`);
          values.push(req.body[field]);
          idx++;
        }
      }

      // 3. If poster is uploaded
      if (req.file) {
        const poster_url = req.file.path;
        const poster_public_id = req.file.filename;

        updates.push(`poster_url = $${idx}`);
        values.push(poster_url);
        idx++;

        updates.push(`poster_public_id = $${idx}`);
        values.push(poster_public_id);
        idx++;

        // delete old poster from cloudinary
        const oldPublicId = oldMovie.rows[0].poster_public_id;
        if (oldPublicId) {
          await cloudinary.uploader.destroy(oldPublicId);
        }
      }

      if (updates.length === 0) {
        return res.status(400).json({
          success: false,
          message: "No fields provided to update",
        });
      }

      updates.push(`updated_at = NOW()`);

      values.push(id);

      const updateQuery = `
        UPDATE movies
        SET ${updates.join(", ")}
        WHERE id = $${idx}
        RETURNING *
      `;

      const { rows } = await pool.query(updateQuery, values);

      return res.status(200).json({
        success: true,
        message: "Movie updated successfully",
        data: rows[0],
      });
    } catch (err) {
      console.error(err);
      return res.status(500).json({
        success: false,
        message: "Internal server error",
      });
    }
  }
);

// delete a movie
router.delete("/:id", authenticate, authorizeRoles("ADMIN"), isActive, async (req, res) => {
  const { id } = req.params;
  try {
    const { rowCount } = await pool.query(`
            DELETE FROM movies
            WHERE id = $1`, [id]);
    if (rowCount === 0) {
      return res.status(404).json({
        success: false,
        message: "Movie not found"
      });
    }
    return res.status(200).json({
      success: true,
      message: "Movie deleted successfully"
    });
  } catch (error) {
    console.error(error);
    return res.status(500).json({
      success: false,
      message: "Internal server error"
    });
  }
});

// add a movie to languages
router.post("/:id/languages", authenticate, authorizeRoles("ADMIN"), isActive, async (req, res) => {
  const movieId = Number(req.params.id);
  const { languages } = req.body;

  if (!Number.isInteger(movieId) || !Array.isArray(languages) || languages.length === 0) {
    return res.status(400).json({
      success: false,
      message: "Invalid movie id or languages"
    });
  }

  // normalize language names
  const normalized = [...new Set(
    languages.map(l => l.trim().toLowerCase()).filter(Boolean)
  )];

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    // check movie exists
    const movieRes = await client.query(
      `SELECT id FROM movies WHERE id = $1 AND is_active = true`,
      [movieId]
    );
    if (movieRes.rows.length === 0) {
      await client.query("ROLLBACK");
      return res.status(404).json({
        success: false,
        message: "Movie not found or inactive"
      });
    }

    // fetch languages id
    const langRes = await client.query(
      `
            SELECT id, LOWER(name) AS name
            FROM languages
            WHERE LOWER(name) = ANY($1)
            `,
      [normalized]
    );

    if (langRes.rows.length !== normalized.length) {
      await client.query("ROLLBACK");
      return res.status(400).json({
        success: false,
        message: "One or more languages do not exist"
      });
    }

    // insert mappings (idempotent)
    await client.query(
      `
            INSERT INTO movie_language (movie_id, language_id)
            SELECT $1, id
            FROM languages
            WHERE LOWER(name) = ANY($2)
            ON CONFLICT DO NOTHING
            `,
      [movieId, normalized]
    );

    await client.query("COMMIT");

    return res.status(201).json({
      success: true,
      message: "Languages added to movie successfully"
    });
  } catch (err) {
    await client.query("ROLLBACK");
    console.error(err);
    return res.status(500).json({
      success: false,
      message: "Internal server error"
    });
  } finally {
    client.release();
  }
});

// add a movie to genres
router.post("/:id/genres", authenticate, authorizeRoles("ADMIN"), isActive, async (req, res) => {
  const movieId = Number(req.params.id);
  const { genres } = req.body;
  if (!Number.isInteger(movieId) || !genres) {
    return res.status(400).json({
      success: false,
      message: "Invalid movie id or genres"
    });
  }

  const normalizedGenres = [...new Set(
    genres.map(g => g.trim().toLowerCase()).filter(Boolean)
  )];

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    // check movie exists
    const movieRes = await client.query(
      `SELECT id FROM movies WHERE id = $1 AND is_active = true`,
      [movieId]
    );
    if (movieRes.rows.length === 0) {
      await client.query("ROLLBACK");
      return res.status(404).json({
        success: false,
        message: "Movie not found or inactive"
      });
    }

    // fetch genres id
    const genreRes = await client.query(
      `
            SELECT id, LOWER(name) AS name
            FROM genres
            WHERE LOWER(name) = ANY($1)
            `,
      [normalizedGenres]
    );

    if (genreRes.rows.length !== normalizedGenres.length) {
      await client.query("ROLLBACK");
      return res.status(400).json({
        success: false,
        message: "One or more genres do not exist"
      });
    }

    // insert mappings (idempotent)
    await client.query(
      `
            INSERT INTO movie_genre (movie_id, genre_id)
            SELECT $1, id
            FROM genres
            WHERE LOWER(name) = ANY($2)
            ON CONFLICT DO NOTHING
            `,
      [movieId, normalizedGenres]
    );

    await client.query("COMMIT");

    return res.status(201).json({
      success: true,
      message: "Genres added to movie successfully"
    });
  } catch (err) {
    await client.query("ROLLBACK");
    console.error(err);
    return res.status(500).json({
      success: false,
      message: "Internal server error"
    });
  } finally {
    client.release();
  }
});

// add a movie to cities
router.post("/:id/cities", authenticate, authorizeRoles("ADMIN"), isActive, async (req, res) => {
  const movieId = Number(req.params.id);
  const { cities } = req.body;
  if (!Number.isInteger(movieId) || !cities) {
    return res.status(400).json({
      success: false,
      message: "Invalid movie id or cities"
    });
  }

  const normalizedCities = [...new Set(
    cities.map(c => c.trim().toLowerCase()).filter(Boolean)
  )];

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    // check movie exists
    const movieRes = await client.query(
      `SELECT id FROM movies WHERE id = $1 AND is_active = true`,
      [movieId]
    );
    if (movieRes.rows.length === 0) {
      await client.query("ROLLBACK");
      return res.status(404).json({
        success: false,
        message: "Movie not found or inactive"
      });
    }

    // fetch cities id
    const cityRes = await client.query(
      `
            SELECT id, LOWER(name) AS name
            FROM cities
            WHERE LOWER(name) = ANY($1)
              AND is_active = true
            `,
      [normalizedCities]
    );

    if (cityRes.rows.length !== normalizedCities.length) {
      await client.query("ROLLBACK");
      return res.status(400).json({
        success: false,
        message: "One or more cities do not exist or inactive"
      });
    }

    // insert mappings (idempotent)
    await client.query(
      `
            INSERT INTO movie_city (movie_id, city_id)
            SELECT $1, id
            FROM cities
            WHERE LOWER(name) = ANY($2)
            ON CONFLICT DO NOTHING
            `,
      [movieId, normalizedCities]
    );

    await client.query("COMMIT");

    return res.status(201).json({
      success: true,
      message: "Cities added to movie successfully"
    });
  } catch (err) {
    await client.query("ROLLBACK");
    console.error(err);
    return res.status(500).json({
      success: false,
      message: "Internal server error"
    });
  } finally {
    client.release();
  }
});

// remove a language from a movie
router.delete("/:id/language", authenticate, authorizeRoles("ADMIN"), isActive, async (req, res) => {
  const movieId = Number(req.params.id);
  const { languageName } = req.body;
  if (!Number.isInteger(movieId) || !languageName) {
    return res.status(400).json({
      success: false,
      message: "Invalid movie id or language name"
    });
  }
  const normalizedLanguage = languageName.trim().toLowerCase();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    // resolve language id
    const langRes = await client.query(
      `SELECT id FROM languages WHERE LOWER(name) = $1`,
      [normalizedLanguage]
    );

    if (langRes.rows.length === 0) {
      await client.query("ROLLBACK");
      return res.status(404).json({
        success: false,
        message: "Language does not exist"
      });
    }

    const languageId = langRes.rows[0].id;
    // check if mapping exists
    const mappingRes = await client.query(
      `
            SELECT 1 FROM movie_language
            WHERE movie_id = $1 AND language_id = $2
            `,
      [movieId, languageId]
    );
    if (mappingRes.rows.length === 0) {
      await client.query("ROLLBACK");
      return res.status(404).json({
        success: false,
        message: "This language is not associated with the given movie"
      });
    }

    // checking if any show exists
    const showRes = await client.query(
      `
            SELECT id FROM shows
            WHERE movie_id = $1 AND language_id = $2
            AND status = 'SCHEDULED'
            `,
      [movieId, languageId]
    );
    if (showRes.rows.length > 0) {
      await client.query("ROLLBACK");
      return res.status(400).json({
        success: false,
        message: "Cannot remove language because shows are already scheduled for this language"
      });
    }

    // delete the mapping
    await client.query(
      `
            DELETE FROM movie_language
            WHERE movie_id = $1 AND language_id = $2
            `,
      [movieId, languageId]
    );

    await client.query("COMMIT");

    return res.status(200).json({
      success: true,
      message: "Language removed from movie successfully"
    });
  } catch (error) {
    await client.query("ROLLBACK");
    console.error(error);
    return res.status(500).json({
      success: false,
      message: "Internal server error"
    });
  } finally {
    client.release();
  }
});

// remove a genre from a movie
router.delete("/:id/genre", authenticate, authorizeRoles("ADMIN"), isActive, async (req, res) => {
  const movieId = Number(req.params.id);
  const { genreName } = req.body;
  if (!Number.isInteger(movieId) || !genreName) {
    return res.status(400).json({
      success: false,
      message: "Invalid movie id or genre name"
    });
  }
  const normalizedGenre = genreName.trim().toLowerCase();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    // resolve genre id
    const genreRes = await client.query(
      `SELECT id FROM genres WHERE LOWER(name) = $1`,
      [normalizedGenre]
    );
    if (genreRes.rows.length === 0) {
      await client.query("ROLLBACK");
      return res.status(404).json({
        success: false,
        message: "Genre does not exist"
      });
    }
    const genreId = genreRes.rows[0].id;
    // check if mapping exists
    const mappingRes = await client.query(
      `
            SELECT 1 FROM movie_genre
            WHERE movie_id = $1 AND genre_id = $2
            `,
      [movieId, genreId]
    );
    if (mappingRes.rows.length === 0) {
      await client.query("ROLLBACK");
      return res.status(404).json({
        success: false,
        message: "This genre is not associated with the given movie"
      });
    }
    // delete the mapping
    await client.query(
      `
            DELETE FROM movie_genre
            WHERE movie_id = $1 AND genre_id = $2
            `,
      [movieId, genreId]
    );
    await client.query("COMMIT");
    return res.status(200).json({
      success: true,
      message: "Genre removed from movie successfully"
    });
  } catch (error) {
    await client.query("ROLLBACK");
    console.error(error);
    return res.status(500).json({
      success: false,
      message: "Internal server error"
    });
  } finally {
    client.release();
  }
});

// remove a city from a movie
router.delete("/:id/city", authenticate, authorizeRoles("ADMIN"), isActive, async (req, res) => {
  const movieId = Number(req.params.id);
  const { cityName } = req.body;
  if (!Number.isInteger(movieId) || !cityName) {
    return res.status(400).json({
      success: false,
      message: "Invalid movie id or city name"
    });
  }
  const normalizedCity = cityName.trim().toLowerCase();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    // resolve city id
    const cityRes = await client.query(
      `SELECT id FROM cities WHERE LOWER(name) = $1`,
      [normalizedCity]
    );
    if (cityRes.rows.length === 0) {
      await client.query("ROLLBACK");
      return res.status(404).json({
        success: false,
        message: "City does not exist"
      });
    }
    const cityId = cityRes.rows[0].id;
    // check if mapping exists
    const mappingRes = await client.query(
      `
            SELECT 1 FROM movie_city
            WHERE movie_id = $1 AND city_id = $2
            `,
      [movieId, cityId]
    );
    if (mappingRes.rows.length === 0) {
      await client.query("ROLLBACK");
      return res.status(404).json({
        success: false,
        message: "This city is not associated with the given movie"
      });
    }
    // check if any show exists for this movie in this city
    const showRes = await client.query(
      `
            SELECT s.id 
            FROM shows s
            JOIN screens sc ON s.screen_id = sc.id
            JOIN theaters t ON sc.theater_id = t.id
            WHERE s.movie_id = $1 AND t.city_id = $2
            AND s.status = 'SCHEDULED'
            `,
      [movieId, cityId]
    );
    if (showRes.rows.length > 0) {
      await client.query("ROLLBACK");
      return res.status(400).json({
        success: false,
        message: "Cannot remove city because shows are already scheduled for this city"
      });
    }

    // delete the mapping
    await client.query(
      `
            DELETE FROM movie_city
            WHERE movie_id = $1 AND city_id = $2
            `,
      [movieId, cityId]
    );
    await client.query("COMMIT");
    return res.status(200).json({
      success: true,
      message: "City removed from movie successfully"
    });
  } catch (error) {
    await client.query("ROLLBACK");
    console.error(error);
    return res.status(500).json({
      success: false,
      message: "Internal server error"
    });
  } finally {
    client.release();
  }
});

module.exports = router;

