const express = require("express");
const router = express.Router();
const { pool } = require("../../db");
const authenticate = require("../../middleware/authentication");
const authorizeRoles = require("../../middleware/authorizeRoles");
const isActive = require("../../middleware/isActive");

// get a city
router.get("/", authenticate, authorizeRoles("ADMIN"), isActive, async (req, res) => {
    try {
        const result = await pool.query(`SELECT * FROM cities`);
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

// Add a city
router.post("/", authenticate, authorizeRoles("ADMIN"), isActive, async (req, res) => {
    try {
        const { cityName } = req.body;
        if (!cityName || typeof cityName !== 'string') {
            return res.status(400).json({
                success: false,
                message: "Valid city name is required"
            });
        }

        const result = await pool.query(`
            INSERT INTO cities (name)
            VALUES ($1)
            RETURNING *`, [cityName.trim()]);
        return res.status(201).json({
            success: true,
            message: "City added successfully",
            data: result.rows[0]
        });
    } catch (error) {
        if (error.code === '23505') { // unique violation
            return res.status(409).json({
                success: false,
                message: "City name already exists"
            });
        }
        console.error(error);
        return res.status(500).json({
            success: false,
            message: "Internal server error"
        });
    }
});

// Update a city name
router.patch("/:id/name", authenticate, authorizeRoles("ADMIN"), isActive, async (req, res) => {
    const { id } = req.params;
    const { cityName } = req.body;

    if (!cityName || typeof cityName !== 'string') {
        return res.status(400).json({
            success: false,
            message: "Valid city name is required"
        });
    }

    try {
        const result = await pool.query(
            `UPDATE cities
             SET name = $1
             WHERE id = $2
             RETURNING id, name`,
            [cityName.trim(), id]
        );

        if (result.rowCount === 0) {
            return res.status(404).json({
                success: false,
                message: "City not found"
            });
        }

        return res.json({
            success: true,
            message: "City name updated successfully",
            data: result.rows[0]
        });
    } catch (err) {
        if (err.code === '23505') { // unique violation
            return res.status(409).json({
                success: false,
                message: "City name already exists"
            });
        }

        console.error(err);
        return res.status(500).json({
            success: false,
            message: "Internal server error"
        });
    }
});

// Enable/Disable a city
router.patch("/:id/status", authenticate, authorizeRoles("ADMIN"), isActive, async (req, res) => {
    const { id } = req.params;
    const { is_active } = req.body;

    if (is_active === undefined || typeof is_active !== 'boolean') {
        return res.status(400).json({
            success: false,
            message: "Valid status (is_active: boolean) is required"
        });
    }

    try {
        //checking if city exists
        const city = await pool.query(
            `SELECT id, is_active FROM cities WHERE id = $1`,
            [id]
        );
        if (city.rowCount === 0) {
            return res.status(404).json({
                success: false,
                message: "City not found"
            });
        }

        if (city.rows[0].is_active === is_active) {
            return res.status(400).json({
                success: false,
                message: "City status is already " + (is_active ? "active" : "inactive")
            });
        }
        const result = await pool.query(
            `UPDATE cities
             SET is_active = $1
             WHERE id = $2
             RETURNING id, is_active`,
            [is_active, id]
        );

        if (result.rowCount === 0) {
            return res.status(404).json({
                success: false,
                message: "City not found"
            });
        }

        return res.json({
            success: true,
            message: "City status updated successfully",
            data: result.rows[0]
        });
    } catch (err) {
        console.error(err);
        return res.status(500).json({
            success: false,
            message: "Internal server error"
        });
    }
});

module.exports = router;

