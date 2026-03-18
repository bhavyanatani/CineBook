const express = require("express");
const router = express.Router();
const { pool } = require("../../db");
const authenticate = require("../../middleware/authentication");
const authorizeRoles = require("../../middleware/authorizeRoles");
const isActive = require("../../middleware/isActive");

//create a new theater
router.post("/", authenticate, authorizeRoles("THEATER_OWNER"), isActive, async (req, res) => {
    const ownerId = Number(req.user.id);
    if (!Number.isInteger(ownerId)) {
        return res.status(401).json({
            success: false,
            message: "Unauthorized"
        });
    }
    const { name, city, address } = req.body;
    if (!name || !city || !address) {
        return res.status(400).json({
            success: false,
            message: "All fields are required"
        });
    }

    try {
        //checking if owner is active
        const userRes = await pool.query(`
            SELECT id
            FROM users
            WHERE id = $1
                AND account_status = 'ACTIVE'`,
            [ownerId]);
        if (userRes.rows.length === 0) {
            return res.status(403).json({
                success: false,
                message: "Forbidden: Account is not active"
            });
        }
        //checking if city exists
        const cityRes = await pool.query(`
            SELECT id
            FROM cities
            WHERE LOWER(name) = LOWER($1)
                AND is_active = TRUE`,
            [city]);
        if (cityRes.rows.length === 0) {
            return res.status(404).json({
                success: false,
                message: "City not found"
            });
        }
        const cityId = cityRes.rows[0].id;
        //creating theater
        const theaterRes = await pool.query(`
            INSERT INTO theaters (name,city_id,owner_id,address,status)
            VALUES ($1,$2,$3,$4,'PENDING')
            RETURNING id,name,city_id,owner_id,address,status`,
            [name, cityId, ownerId, address]);
        return res.status(201).json({
            success: true,
            message: "Theater created successfully",
            theater: theaterRes.rows[0]
        });
    } catch (error) {
        console.error("Error creating theater:", error);
        return res.status(500).json({
            success: false,
            message: "Internal server error"
        })
    }
});

//get all theater of the owner
router.get("/", authenticate, authorizeRoles("THEATER_OWNER"), isActive, async (req, res) => {
    const ownerId = Number(req.user.id);
    if (!Number.isInteger(ownerId)) {
        return res.status(401).json({ message: "Unauthorized" });
    }
    try {
        const theaterRes = await pool.query(`
            SELECT t.id,t.name,c.name as city,t.owner_id,t.address,t.status
            FROM theaters t
            JOIN cities c ON t.city_id = c.id
            WHERE t.owner_id = $1`,
            [ownerId]);
        return res.status(200).json({ theaters: theaterRes.rows });
    } catch (error) {
        console.error("Error getting theaters:", error);
        return res.status(500).json({ message: "Internal server error" })
    }
});

//updating the theater
router.patch("/:id", authenticate, authorizeRoles("THEATER_OWNER"), isActive, async (req, res) => {
    const ownerId = Number(req.user.id);
    if (!Number.isInteger(ownerId)) {
        return res.status(401).json({ message: "Unauthorized" });
    }
    const theaterId = Number(req.params.id);
    if (!Number.isInteger(theaterId)) {
        return res.status(400).json({ message: "Invalid theater ID" });
    }
    const allowedFields = ["name", "address"];
    const updates = [];
    const values = [];
    let idx = 1;
    for (const field of allowedFields) {
        if (req.body[field] !== undefined) {
            updates.push(`${field} = $${idx++}`);
            values.push(req.body[field]);
        }
    }
    if (updates.length === 0) {
        return res.status(400).json({ message: "No fields provided to update" });
    }
    values.push(theaterId);
    const updateQuery = `
        UPDATE theaters
        SET ${updates.join(", ")}
        WHERE id = $${idx}
        RETURNING id, name, city_id, owner_id, address, status`;

    const client = await pool.connect();
    try {
        await client.query("BEGIN");

        // Checking if theater belongs to owner
        const ownerRes = await client.query(`
            SELECT id,status
            FROM theaters
            WHERE id = $1
                AND owner_id = $2`, [theaterId, ownerId]);

        if (ownerRes.rows.length === 0) {
            await client.query("ROLLBACK");
            return res.status(404).json({ message: "Theater not found" });
        }

        // Checking if theater is active
        if (ownerRes.rows[0].status === "SUSPENDED" || ownerRes.rows[0].status === "REJECTED") {
            await client.query("ROLLBACK");
            return res.status(403).json({ message: "Forbidden: Theater is not editable in its current status" });
        }

        // Checking owner is active
        const userRes = await client.query(`
            SELECT id
            FROM users
            WHERE id = $1
                AND account_status = 'ACTIVE'`, [ownerId]);

        if (userRes.rows.length === 0) {
            await client.query("ROLLBACK");
            return res.status(403).json({ message: "Forbidden: Only active theater owners can update theaters" });
        }

        const theaterRes = await client.query(updateQuery, values);
        await client.query("COMMIT");

        return res.status(200).json({
            success: true,
            message: "Theater updated successfully",
            theater: theaterRes.rows[0]
        });
    } catch (error) {
        await client.query("ROLLBACK");
        console.error("Error updating theater:", error);
        return res.status(500).json({ message: "Internal server error" });
    } finally {
        client.release();
    }
});

//add a screen to a theater
router.post("/:id/screens", authenticate, authorizeRoles("THEATER_OWNER"), isActive, async (req, res) => {
    const ownerId = Number(req.user.id);
    if (!Number.isInteger(ownerId)) {
        return res.status(401).json({ message: "Unauthorized" });
    }
    const theaterId = Number(req.params.id);
    if (!Number.isInteger(theaterId)) {
        return res.status(400).json({ message: "Invalid theater ID" });
    }
    const { name, total_seats } = req.body;
    if (!name || !total_seats || total_seats <= 0) {
        return res.status(400).json({ message: "All fields are required" });
    }
    try {
        //checking if theater belongs to owner
        const theaterRes = await pool.query(`
            SELECT id, status
            FROM theaters
            WHERE id = $1
              AND owner_id = $2
        `, [theaterId, ownerId]);

        if (theaterRes.rows.length === 0) {
            return res.status(404).json({
                success: false,
                message: "Theater not found"
            });
        }

        // Check if theater is approved
        if (theaterRes.rows[0].status !== "APPROVED") {
            return res.status(403).json({
                success: false,
                message: "Theater is not approved yet"
            });
        } 
        //checking if screen name is unique
        const screenNameRes = await pool.query(`
            SELECT id
            FROM screens
            WHERE name = $1
                AND theater_id = $2`, [name, theaterId]);
        if (screenNameRes.rows.length > 0) {
            return res.status(400).json({ message: "Screen name already exists" });
        }
        const screenRes = await pool.query(`
            INSERT INTO screens (name, theater_id, total_seats)
            VALUES ($1, $2, $3)
            RETURNING id, name, theater_id, total_seats`, [name, theaterId, total_seats]);
        return res.status(201).json({
            success: true,
            message: "Screen added successfully",
            screen: screenRes.rows[0]
        });
    } catch (error) {
        console.error("Error adding screen:", error);
        return res.status(500).json({ message: "Internal server error" });
    }
});

//get all screens of a theater
router.get("/:id/screens", authenticate, authorizeRoles("THEATER_OWNER"), isActive, async (req, res) => {
    const ownerId = Number(req.user.id);
    if (!Number.isInteger(ownerId)) {
        return res.status(401).json({ message: "Unauthorized" });
    }
    const theaterId = Number(req.params.id);
    if (!Number.isInteger(theaterId)) {
        return res.status(400).json({ message: "Invalid theater ID" });
    }
    try {
        const screenRes = await pool.query(`
            SELECT s.id,s.name,s.total_seats,t.name as theater_name
            FROM screens s
            JOIN theaters t ON s.theater_id = t.id
            WHERE s.theater_id = $1
                AND t.owner_id = $2`, [theaterId, ownerId]);
        return res.status(200).json({ screens: screenRes.rows });
    } catch (error) {
        console.error("Error getting screens:", error);
        return res.status(500).json({ message: "Internal server error" });
    }
});

module.exports = router;