const express = require("express");
const router = express.Router();
const { pool } = require("../../db");
const authenticate = require("../../middleware/authentication");
const authorizeRoles = require("../../middleware/authorizeRoles");
const isActive = require("../../middleware/isActive");

// get all languages
router.get("/", authenticate, authorizeRoles("ADMIN"), isActive, async (req, res) => {
  try {
    const result = await pool.query(`SELECT * FROM languages`);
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

// add a language
router.post("/", authenticate, authorizeRoles("ADMIN"), isActive, async (req, res) => {
  try {
    const { name } = req.body;
    if (!name) {
      return res.status(400).json({
        success: false,
        message: "Language name is required"
      });
    }
    const { rows } = await pool.query(`
            INSERT INTO languages(name)
            VALUES($1)
            RETURNING *`, [name]);
    return res.status(201).json({
      success: true,
      message: "Language added successfully",
      data: rows[0]
    });
  } catch (error) {
    if (error.code === "23505") {
      return res.status(400).json({
        success: false,
        message: "Language already exists"
      });
    }
    console.error(error);
    return res.status(500).json({
      success: false,
      message: "Internal server error"
    });
  }
});

// delete a language
router.delete("/:id", authenticate, authorizeRoles("ADMIN"), isActive, async (req, res) => {
  const langId = Number(req.params.id);

  if (!Number.isInteger(langId)) {
    return res.status(400).json({
      success: false,
      message: "Invalid language ID"
    });
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    // check language exists
    const langRes = await client.query(
      `SELECT id FROM languages WHERE id = $1`,
      [langId]
    );

    if (langRes.rows.length === 0) {
      await client.query("ROLLBACK");
      return res.status(404).json({
        success: false,
        message: "Language not found"
      });
    }

    // check usage in shows
    const showRes = await client.query(
      `
            SELECT 1 FROM shows
            WHERE language_id = $1
            LIMIT 1
            `,
      [langId]
    );

    if (showRes.rows.length > 0) {
      await client.query("ROLLBACK");
      return res.status(400).json({
        success: false,
        message: "Language is used in shows"
      });
    }

    // check usage in movies
    const movieRes = await client.query(
      `
            SELECT 1 FROM movie_language
            WHERE language_id = $1
            LIMIT 1
            `,
      [langId]
    );

    if (movieRes.rows.length > 0) {
      await client.query("ROLLBACK");
      return res.status(400).json({
        success: false,
        message: "Language is associated with movies"
      });
    }

    // safe delete
    const { rows } = await client.query(
      `
            DELETE FROM languages
            WHERE id = $1
            RETURNING *
            `,
      [langId]
    );

    await client.query("COMMIT");

    return res.status(200).json({
      success: true,
      message: "Language deleted successfully",
      data: rows[0]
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

module.exports = router;

