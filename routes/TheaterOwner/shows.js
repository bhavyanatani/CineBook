const express = require("express");
const router = express.Router();
const { pool } = require("../../db");
const authenticate = require("../../middleware/authentication");
const authorizeRoles = require("../../middleware/authorizeRoles");
const isActive = require("../../middleware/isActive");

//schedule a new show
router.post("/", authenticate, authorizeRoles("THEATER_OWNER"), isActive, async (req, res) => {
    const { movie_id, screen_id, language_id, show_time, duration_snapshot, price_regular, price_premium, price_recliner } = req.body;
    const ownerId = Number(req.user.id);
    if (!Number.isInteger(ownerId)) {
        return res.status(401).json({ message: "Unauthorized" })
    }
    if (!Number.isInteger(movie_id) || !Number.isInteger(screen_id) || !Number.isInteger(language_id)) {
        return res.status(400).json({
            success: false,
            message: "Invalid movie_id, screen_id or language_id"
        })
    }
    if (!Number.isInteger(duration_snapshot) || duration_snapshot <= 0) {
        return res.status(400).json({
            success: false,
            message: "Invalid duration_snapshot"
        })
    }
    if (!Number.isInteger(price_regular) || !Number.isInteger(price_premium) || !Number.isInteger(price_recliner)) {
        return res.status(400).json({
            success: false,
            message: "Invalid price_regular, price_premium or price_recliner"
        })
    }
    if (price_regular <= 0 || price_premium <= 0 || price_recliner <= 0) {
        return res.status(400).json({
            success: false,
            message: "Prices must be greater than 0"
        })
    }
    const showTime = new Date(show_time);
    if (isNaN(showTime.getTime())) {
        return res.status(400).json({
            success: false,
            message: "Invalid show_time format"
        });
    }
    //checking if show_time > NOW()
    const now = new Date();
    const minTime = new Date(now.getTime() + 5 * 60 * 1000);
    if (showTime < minTime) {
        return res.status(400).json({
            success: false,
            message: "Show time must be at least 5 minutes in the future"
        });
    }

    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        //checking owner owns the screen
        const screenRes = await client.query(`
            SELECT s.id,t.status,t.city_id
            FROM screens s
            JOIN theaters t ON s.theater_id = t.id
            WHERE s.id = $1
                AND t.owner_id = $2
            LIMIT 1`, [screen_id, ownerId])
        if (screenRes.rows.length === 0) {
            await client.query("ROLLBACK");
            return res.status(404).json({
                success: false,
                message: "Screen not found"
            })
        }
        const theaterStatus = screenRes.rows[0].status;
        const cityId = screenRes.rows[0].city_id;
        if (theaterStatus === "SUSPENDED" || theaterStatus === "REJECTED" || theaterStatus === "PENDING") {
            await client.query("ROLLBACK");
            return res.status(403).json({
                success: false,
                message: "Cannot schedule show as theater is not active"
            })
        }
        //checking if movie is active , available in the city and the language
        const movieRes = await client.query(`
            SELECT m.id,m.duration
            FROM movies m
            JOIN movie_city mc ON m.id = mc.movie_id
            JOIN movie_language ml ON m.id = ml.movie_id
            WHERE m.id = $1
                AND m.is_active = TRUE
                AND mc.city_id = $2
                AND ml.language_id = $3
            LIMIT 1`, [movie_id, cityId, language_id])
        if (movieRes.rows.length === 0) {
            await client.query("ROLLBACK");
            return res.status(404).json({
                success: false,
                message: "Movie not available in this city/language or inactive"
            })
        }
        const endTime = new Date(showTime.getTime() + duration_snapshot * 60 * 1000);
        //checking for overlapping shows
        const overlapRes = await client.query(`
            SELECT 1
            FROM shows
            WHERE screen_id = $1
                AND status = 'SCHEDULED'
                AND show_time < ($2::timestamp + ($3 * interval '1 minute'))
                AND ($2::timestamp) < (show_time + (duration_snapshot * interval '1 minute'))
            LIMIT 1
        `, [screen_id, showTime, duration_snapshot]);

        if (overlapRes.rows.length > 0) {
            await client.query("ROLLBACK");
            return res.status(409).json({
                success: false,
                message: "Show overlaps with an existing scheduled show"
            });
        }

        //checking if duration_snapshot >= duration of movie
        if(duration_snapshot < movieRes.rows[0].duration){
            await client.query("ROLLBACK");
            return res.status(400).json({
                success: false,
                message: "Duration snapshot is less than movie duration"
            })
        }

        //checking if there are any seats in the screen
        const seatsCheckRes = await client.query(`
            SELECT 1
            FROM seats
            WHERE screen_id = $1
            LIMIT 1`, [screen_id])
        if (seatsCheckRes.rows.length === 0) {
            await client.query("ROLLBACK");
            return res.status(404).json({
                success: false,
                message: "No seats found in this screen"
            })
        }

        //inserting the show
        const insertRes = await client.query(`
            INSERT INTO shows (movie_id,screen_id,language_id,show_time,duration_snapshot,price_regular,price_premium,price_recliner)
            VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
            RETURNING id`, [movie_id, screen_id, language_id, showTime, duration_snapshot, price_regular, price_premium, price_recliner])
        const showId = insertRes.rows[0].id

        //inserting the show seats
        await client.query(`
            INSERT INTO show_seats (show_id,seat_id,status,locked_by,locked_until)
            SELECT $1,id,'AVAILABLE',null,null
            FROM seats
            WHERE screen_id = $2`, [showId, screen_id]);

        await client.query("COMMIT");
        return res.status(201).json({
            success: true,
            message: "Show scheduled successfully",
            show_id: showId
        })

    } catch (error) {
        await client.query("ROLLBACK");
        if (error.code === "23505") {
            return res.status(409).json({
                success: false,
                message: "Show already exists at this time on this screen"
            });
        }
        console.error("Error scheduling show:", error)
        return res.status(500).json({
            success: false,
            message: "Internal server error"
        })
    } finally {
        client.release();
    }
});

//list all shows for the theater
router.get("/", authenticate, authorizeRoles("THEATER_OWNER"), isActive, async (req, res) => {
    const ownerId = Number(req.user.id);
    if (!Number.isInteger(ownerId)) {
        return res.status(401).json({ message: "Unauthorized" })
    }
    try {
        const showsRes = await pool.query(`
            SELECT s.id,m.title as movie_title,s.show_time,sc.name as screen_name,l.name as language_name,s.duration_snapshot,s.price_regular,s.price_premium,s.price_recliner,s.status,s.is_active,s.created_at,s.updated_at
            FROM shows s
            JOIN screens sc ON s.screen_id = sc.id
            JOIN theaters t ON sc.theater_id = t.id
            JOIN movies m ON s.movie_id = m.id
            JOIN languages l ON s.language_id = l.id
            WHERE t.owner_id = $1
            ORDER BY s.show_time ASC`, [ownerId])
        return res.status(200).json({
            success: true,
            shows: showsRes.rows
        })
    } catch (error) {
        console.error("Error listing shows:", error)
        return res.status(500).json({
            success: false,
            message: "Internal server error"
        })
    }
});

//edit show details
router.patch("/:id", authenticate, authorizeRoles("THEATER_OWNER"), isActive, async (req, res) => {
    const ownerId = Number(req.user.id);
    if (!Number.isInteger(ownerId)) {
        return res.status(401).json({ message: "Unauthorized" })
    }
    const showId = Number(req.params.id);
    if (!Number.isInteger(showId)) {
        return res.status(400).json({ message: "Invalid show ID" })
    }
    const allowedFiels = ["show_time", "is_active"]
    const updates = [];
    const values = [];
    let i = 1;
    let showTimeDetection = 0;
    for (const field of allowedFiels) {
        if (req.body[field] !== undefined) {
            if (field === "show_time") {
                showTimeDetection = 1;
                const d = new Date(req.body.show_time);
                if (isNaN(d.getTime())) {
                    return res.status(400).json({
                        success: false,
                        message: "Invalid show_time"
                    });
                }
                updates.push(`${field} = $${i}`);
                values.push(d);
                i++;
            } else if (field === "is_active") {
                if (typeof req.body.is_active !== "boolean") {
                    return res.status(400).json({
                        success: false,
                        message: "Invalid is_active"
                    });
                }
                updates.push(`${field} = $${i}`);
                values.push(req.body.is_active);
                i++;
            }
        }
    }
    if (updates.length === 0) {
        return res.status(400).json({
            success: false,
            message: "No fields to update"
        })
    }
    values.push(showId);
    const updateQuery = `
        UPDATE shows
        SET ${updates.join(", ")}
        WHERE id = $${i}
        RETURNING id`
    const client = await pool.connect();
    try {
        //checking if owner owns the show
        await client.query("BEGIN");
        const ownerRes = await client.query(`
            SELECT s.id
            FROM shows s
            JOIN screens sc ON s.screen_id = sc.id
            JOIN theaters t ON sc.theater_id = t.id
            WHERE s.id = $1 AND t.owner_id = $2`, [showId, ownerId])
        if (ownerRes.rows.length === 0) {
            await client.query("ROLLBACK");
            return res.status(403).json({
                success: false,
                message: "You do not own this show"
            })
        }
        //checking if show exists
        const showRes = await client.query(`
            SELECT id,status,screen_id,duration_snapshot
            FROM shows
            WHERE id = $1`, [showId])
        if (showRes.rows.length === 0) {
            await client.query("ROLLBACK");
            return res.status(404).json({
                success: false,
                message: "Show not found"
            })
        }
        const show = showRes.rows[0];
        if (show.status === "CANCELLED" || show.status === "COMPLETED") {
            await client.query("ROLLBACK");
            return res.status(400).json({
                success: false,
                message: "Cannot update cancelled or completed show"
            })
        }
        //checking if show is booked
        const bookingRes = await client.query(`
            SELECT id
            FROM bookings
            WHERE show_id = $1
            LIMIT 1`, [showId])
        if (bookingRes.rows.length > 0) {
            await client.query("ROLLBACK");
            return res.status(400).json({
                success: false,
                message: "Cannot update show with bookings"
            })
        }
        if (showTimeDetection === 1) {
            const d = new Date(req.body.show_time);
            //checking for overlap
            const overlapRes = await client.query(`
                SELECT 1
                FROM shows
                WHERE screen_id = $1
                    AND status = 'SCHEDULED'
                    AND show_time < ($2::timestamp + ($3 * interval '1 minute'))
                    AND ($2::timestamp) < (show_time + (duration_snapshot * interval '1 minute'))
                    AND id <> $4
                LIMIT 1`, [show.screen_id, d, show.duration_snapshot, showId])
            if (overlapRes.rows.length > 0) {
                await client.query("ROLLBACK");
                return res.status(409).json({
                    success: false,
                    message: "Show overlaps with another show"
                })
            }
        }
        //updating the show
        await client.query(updateQuery, values)
        await client.query("COMMIT");
        return res.status(200).json({
            success: true,
            message: "Show updated successfully"
        })
    } catch (error) {
        await client.query("ROLLBACK");
        console.error("Error updating show:", error)
        return res.status(500).json({
            success: false,
            message: "Internal server error"
        })
    } finally {
        client.release();
    }
});

//cancel a show
router.patch("/:id/cancel", authenticate, authorizeRoles("THEATER_OWNER"), isActive, async (req, res) => {
    const ownerId = Number(req.user.id);
    if (!Number.isInteger(ownerId)) {
        return res.status(401).json({ message: "Unauthorized" })
    }
    const showId = Number(req.params.id);
    if (!Number.isInteger(showId)) {
        return res.status(400).json({ message: "Invalid show ID" })
    }
    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        //checking if owner owns the show
        const ownerRes = await client.query(`
            SELECT s.id
            FROM shows s
            JOIN screens sc ON s.screen_id = sc.id
            JOIN theaters t ON sc.theater_id = t.id
            WHERE s.id = $1 AND t.owner_id = $2`, [showId, ownerId])
        if (ownerRes.rows.length === 0) {
            await client.query("ROLLBACK");
            return res.status(403).json({
                success: false,
                message: "You do not own this show"
            })
        }
        //checking if show exists
        const showRes = await client.query(`
            SELECT status
            FROM shows
            WHERE id = $1
            FOR UPDATE`, [showId])
        if (showRes.rows.length === 0) {
            await client.query("ROLLBACK");
            return res.status(404).json({
                success: false,
                message: "Show not found"
            })
        }
        const show = showRes.rows[0];
        if (show.status === "CANCELLED" || show.status === "COMPLETED") {
            await client.query("ROLLBACK");
            return res.status(400).json({
                success: false,
                message: "Cannot cancel cancelled or completed show"
            })
        }
        //cancelling the show
        await client.query(`
            UPDATE shows
            SET status = 'CANCELLED'
            WHERE id = $1
                AND is_active = true
            RETURNING id`, [showId])

        //freeing the seats
        await client.query(`
            UPDATE show_seats
            SET status = 'AVAILABLE',
                locked_until = NULL,
                locked_by = NULL
            WHERE show_id = $1`, [showId])

        //cancelling the bookings
        await client.query(`
            UPDATE bookings
            SET status = 'CANCELLED'
            WHERE show_id = $1
                AND status IN ('PENDING', 'CONFIRMED')`, [showId])
        await client.query("COMMIT");
        return res.status(200).json({
            success: true,
            message: "Show cancelled successfully"
        })
    } catch (error) {
        await client.query("ROLLBACK");
        console.error("Error cancelling show:", error)
        return res.status(500).json({
            success: false,
            message: "Internal server error"
        })
    } finally {
        client.release();
    }
});

//control pricing
router.patch("/:id/price", authenticate, authorizeRoles("THEATER_OWNER"), isActive, async (req, res) => {
    const ownerId = Number(req.user.id);
    if (!Number.isInteger(ownerId)) {
        return res.status(401).json({ message: "Unauthorized" })
    }
    const showId = Number(req.params.id);
    if (!Number.isInteger(showId)) {
        return res.status(400).json({ message: "Invalid show ID" })
    }
    const allowedFiels = ["price_regular", "price_premium", "price_recliner"];
    const updateFields = [];
    const values = [];
    let idx = 1;
    for (const field of allowedFiels) {
        if (req.body[field] !== undefined) {
            const value = Number(req.body[field]);
            if (!Number.isInteger(value) || value <= 0) {
                return res.status(400).json({
                    success: false,
                    message: `Invalid value for ${field}`
                })
            }
            updateFields.push(`${field} = $${idx}`);
            values.push(value);
            idx++;
        }
    }
    if (updateFields.length === 0) {
        return res.status(400).json({
            success: false,
            message: "No valid fields to update"
        })
    }
    values.push(showId);
    const updateQuery = `
        UPDATE shows
        SET ${updateFields.join(", ")}
        WHERE id = $${idx}
        RETURNING id, price_regular, price_premium, price_recliner`;
    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        //checking if owner owns the show
        const ownerRes = await client.query(`
            SELECT s.id
            FROM shows s
            JOIN screens sc ON s.screen_id = sc.id
            JOIN theaters t ON sc.theater_id = t.id
            WHERE s.id = $1 AND t.owner_id = $2`, [showId, ownerId])
        if (ownerRes.rows.length === 0) {
            await client.query("ROLLBACK");
            return res.status(403).json({
                success: false,
                message: "You do not own this show"
            })
        }
        //checking if show is active
        const showRes = await client.query(`
            SELECT id,status
            FROM shows
            WHERE id = $1
            FOR UPDATE`, [showId])
        if (showRes.rows.length === 0) {
            await client.query("ROLLBACK");
            return res.status(404).json({
                success: false,
                message: "Show not found"
            })
        }
        const show = showRes.rows[0];
        if (show.status === "CANCELLED" || show.status === "COMPLETED") {
            await client.query("ROLLBACK");
            return res.status(409).json({
                success: false,
                message: "Cannot update prices for cancelled or completed show"
            })
        }
        //checking if booking exists
        const bookingRes = await client.query(`
            SELECT id
            FROM bookings
            WHERE show_id = $1
                AND status IN ('PENDING', 'CONFIRMED')
            LIMIT 1`,
            [showId])
        if (bookingRes.rows.length > 0) {
            await client.query("ROLLBACK");
            return res.status(409).json({
                success: false,
                message: "Cannot update prices for show with bookings"
            })
        }
        const result = await client.query(updateQuery, values);
        if (result.rows.length === 0) {
            await client.query("ROLLBACK");
            return res.status(404).json({
                success: false,
                message: "Failed to update show prices"
            })
        }
        await client.query("COMMIT");
        return res.status(200).json({
            success: true,
            message: "Show prices updated successfully",
            show: result.rows[0]
        })
    } catch (error) {
        await client.query("ROLLBACK");
        console.error("Error updating show prices:", error)
        return res.status(500).json({
            success: false,
            message: "Internal server error"
        })
    } finally {
        client.release();
    }
});

module.exports = router;