const express = require("express");
const router = express.Router();
const { pool } = require("../../db");
const authenticate = require("../../middleware/authentication");
const authorizeRoles = require("../../middleware/authorizeRoles");
const isActive = require("../../middleware/isActive");

// get all genres
router.get("/", authenticate, authorizeRoles("ADMIN"), isActive, async (req, res) => {
    try {
        const result = await pool.query(`SELECT * FROM genres`);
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

// add a genre
router.post("/", authenticate, authorizeRoles("ADMIN"), isActive, async (req, res) => {
    try {
        const { name } = req.body;
        if (!name) {
            return res.status(400).json({
                success: false,
                message: "Genre name is required"
            });
        }
        const { rows } = await pool.query(`
            INSERT INTO genres(name)
            VALUES($1)
            RETURNING *`, [name]);
        return res.status(201).json({
            success: true,
            message: "Genre added successfully",
            data: rows[0]
        });
    } catch (error) {
        if (error.code === "23505") {
            return res.status(400).json({
                success: false,
                message: "Genre already exists"
            });
        }
        console.error(error);
        return res.status(500).json({
            success: false,
            message: "Internal server error"
        });
    }
});

// delete a genre
router.delete("/:id", authenticate, authorizeRoles("ADMIN"), isActive, async (req, res) => {
    const genreId = Number(req.params.id);

    if (!Number.isInteger(genreId)) {
        return res.status(400).json({
            success: false,
            message: "Invalid genre ID"
        });
    }
    const client = await pool.connect();
    try {
        await client.query("BEGIN");

        // check if genre exists
        const genreRes = await client.query(`
            SELECT id FROM genres
            WHERE id = $1`, [genreId]);
        if (genreRes.rows.length === 0) {
            await client.query("ROLLBACK");
            return res.status(404).json({
                success: false,
                message: "Genre not found"
            });
        }

        // check if genre is used in movies
        const movieRes = await client.query(`
            SELECT movie_id FROM movie_genre
            WHERE genre_id = $1 LIMIT 1`, [genreId]);
        if (movieRes.rows.length > 0) {
            await client.query("ROLLBACK");
            return res.status(400).json({
                success: false,
                message: "Genre is used in movies"
            });
        }

        // perform delete
        await client.query(`
            DELETE FROM genres
            WHERE id = $1`, [genreId]);

        await client.query("COMMIT");
        return res.status(200).json({
            success: true,
            message: "Genre deleted successfully"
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
