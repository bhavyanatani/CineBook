const express = require("express");
const cors = require("cors");
require("dotenv").config();
// User Routes
const cityRouter = require("./routes/User/city");
const movieRouter = require("./routes/User/movies");
const theaterRouter = require("./routes/User/theaters");
const showsRouter = require("./routes/User/shows");
const bookingRouter = require("./routes/User/bookings");
const paymentRouter = require("./routes/User/payments");
const userRouter = require("./routes/User/users");
const reviewsRouter = require("./routes/User/reviews");

// Admin Routers
const adminMoviesRouter = require("./routes/Admin/movies");
const adminBookingsPaymentsRouter = require("./routes/Admin/bookings&payments");
const adminCitiesRouter = require("./routes/Admin/cities");
const adminGenresRouter = require("./routes/Admin/genres");
const adminLanguagesRouter = require("./routes/Admin/languages");
const adminTheaterOwnerRequestsRouter = require("./routes/Admin/theaterownerrequests");
const adminTheatersRouter = require("./routes/Admin/theaters");
const adminUsersRouter = require("./routes/Admin/users");

// Theater Owner Routes
const theaterOwnerBookingsRouter = require("./routes/TheaterOwner/bookings");
const theaterOwnerShowsRouter = require("./routes/TheaterOwner/shows");
const theaterOwnerTheatersRouter = require("./routes/TheaterOwner/theaters");
const theaterOwnerSeatsRouter = require("./routes/TheaterOwner/seats");
const theaterOwnerScreensRouter = require("./routes/TheaterOwner/screens");

const { pool, query } = require("./db");
const cron = require("node-cron");

const app = express();

app.use(cors());
app.use(express.json());

// User Routes
app.use("/api/user/cities", cityRouter);
app.use("/api/user/movies", movieRouter);
app.use("/api/user/theaters", theaterRouter);
app.use("/api/user/reviews", reviewsRouter);
app.use("/api/user/shows", showsRouter);
app.use("/api/user/bookings", bookingRouter);
app.use("/api/user/payments", paymentRouter);
app.use("/api/users", userRouter);

// Admin Routes
app.use("/api/admin/movies", adminMoviesRouter);
app.use("/api/admin/bookings-payments", adminBookingsPaymentsRouter);
app.use("/api/admin/cities", adminCitiesRouter);
app.use("/api/admin/genres", adminGenresRouter);
app.use("/api/admin/languages", adminLanguagesRouter);
app.use("/api/admin/theater-owner-requests", adminTheaterOwnerRequestsRouter);
app.use("/api/admin/theaters", adminTheatersRouter);
app.use("/api/admin", adminUsersRouter);

// Theater Owner Routes
app.use("/api/theater-owner", theaterOwnerBookingsRouter);
app.use("/api/theater-owner/shows", theaterOwnerShowsRouter);
app.use("/api/theater-owner/theaters", theaterOwnerTheatersRouter);
app.use("/api/theater-owner/seats", theaterOwnerSeatsRouter);
app.use("/api/theater-owner/screens", theaterOwnerScreensRouter);

const port = process.env.PORT || 5000;

cron.schedule("* * * * *", async () => {
    const client = await pool.connect();
    try {
        await client.query("BEGIN");

        // Expire pending bookings
        await client.query(`
            UPDATE bookings
            SET status = 'EXPIRED'
            WHERE status = 'PENDING'
              AND booking_time + INTERVAL '10 minutes' < NOW()
        `);

        // Free expired seat locks
        await client.query(`
            UPDATE show_seats
            SET status = 'AVAILABLE',
                locked_until = NULL,
                locked_by = NULL
            WHERE status = 'LOCKED'
              AND locked_until < NOW()
        `);

        // Mark shows as COMPLETED (after show_time + duration_snapshot + buffer)
        await client.query(`
            UPDATE shows
            SET status = 'COMPLETED',
                is_active = FALSE
            WHERE status = 'SCHEDULED'
              AND NOW() > (show_time + (duration_snapshot * INTERVAL '1 minute') + INTERVAL '15 minutes')
        `);

        await client.query("COMMIT");
    } catch (err) {
        await client.query("ROLLBACK");
        console.error("Cleanup cron failed", err);
    } finally {
        client.release();
    }
});

const startServer = async () => {
    try {
        await pool.query("SELECT 1");
        console.log("PostgreSQL connected");

        app.listen(port, () => {
            console.log(`Server is running on port ${port}`);
        });
    } catch (err) {
        console.error("Database connection failed", err);
        process.exit(1);
    }
};

startServer();
