# 🎟️ CineBook Backend Documentation

Welcome to the comprehensive documentation for the **CineBook Backend**! This repository powers a robust, scalable movie ticket booking system.

## 🏗️ Architecture Overview

The backend is built using a modern **Node.js + Express** stack, connecting to a **PostgreSQL** database. The architecture follows a modular, feature-based design separated by active roles.

### Key Components:
- **`server.js`**: The main entry point. Sets up Express, handles CORS/routing, and establishes root-level connections. It also includes `node-cron` jobs to:
  - Expire pending bookings older than 10 minutes.
  - Automatically free up expired seat locks.
  - Mark active shows as `COMPLETED` after their scheduled time.
- **`db.js`**: Reusable PostgreSQL connection pool interface using the `pg` library.
- **Role-Based Routing API**: The API surface is cleanly segregated into `User`, `Admin`, and `TheaterOwner` routes.
- **Middleware**:
  - `authentication.js`: Validates JWT tokens provided via the `authToken` header.
  - `authorizeRoles.js`: Ensures the authenticated user possesses the required role (USER, ADMIN, or THEATER_OWNER).
  - `isActive.js`: Blocks suspended accounts from executing secure actions.

---

## 🚀 Getting Started

### Prerequisites
- **Node.js** (v14 or higher recommended)
- **PostgreSQL** (running locally or remotely)
- **Cloudinary Account** (for handling image uploads)

### Installation & Setup

1. **Clone the repository:**
   ```bash
   git clone <repository-url>
   cd TicketBooking/Backend
   ```

2. **Install dependencies:**
   ```bash
   npm install
   ```

3. **Configure Environment Variables:**
   Create a `.env` file in the root of the `Backend` directory and define the following variables required to run the application:
   ```env
   # Database Configuration
   DB_USER=postgres             # PostgreSQL username
   DB_HOST=localhost            # Database host
   DB_NAME=booking_db           # Database name
   DB_PASSWORD=your_password    # PostgreSQL password
   DB_PORT=5432                 # Database port (default is 5432)

   # Authentication
   JWT_SECRET=your_secret_key   # Secret for signing JWT authentication tokens

   # Cloudinary (Image Uploads)
   CLOUDINARY_CLOUD_NAME=name   # Cloudinary cloud name
   CLOUDINARY_API_KEY=api_key   # Cloudinary API key
   CLOUDINARY_API_SECRET=secret # Cloudinary API secret
   ```

4. **Start the Development Server:**
   ```bash
   # Run in development mode (if nodemon is configured)
   npm run dev

   # Standard node execution
   npm start
   ```

---

## 💾 Database Schema

The database uses PostgreSQL and contains highly normalized relational tables to handle a massive volume of transactions without data anomalies.

### Core Entities:
1. **Users (`users`)**: Stores all users along with their role `ENUM('USER', 'THEATER_OWNER', 'ADMIN')` and status.
2. **Movies & Metadata (`movies`, `genres`, `languages`)**:
   - The `movies` table contains details like duration, release date, and ratings.
   - It is mapped using Many-to-Many junction tables: `movie_genre`, `movie_language`, and `movie_city`.
3. **Theaters & Hierarchy (`theaters`, `screens`, `seats`)**:
   - `theaters` belong to a city and an owner.
   - Each theater has multiple `screens`.
   - Each screen contains multiple `seats` of types (REGULAR, PREMIUM, RECLINER).
4. **Shows (`shows`)**: Binds a movie, screen, and language to a specific `show_time`. Contains price snapshots for various seat types.
5. **Bookings & Payments (`bookings`, `payments`)**:
   - Manages transactional integrity.
   - Tracks booking state (`PENDING`, `CONFIRMED`, `CANCELLED`).
6. **Seat Inventory (`show_seats`, `booking_seats`)**:
   - High-concurrency seat locking (`locked_by`, `locked_until`).
   - Ensures no double-bookings happen during the transaction window.

---

## 🛣️ API Routes 

Below is a complete breakdown of all exposed API endpoints.

### 🙎‍♂️ User Routes (`/api/user` & `/api/users`)
*Public and User-level authenticated endpoints for browsing and booking.*

#### General & Identity
| Method | Endpoint | Description |
| :--- | :--- | :--- |
| **POST** | `/api/users/signup` | Register a new user account |
| **POST** | `/api/users/login` | Login and receive an `authToken` |
| **GET** | `/api/users/user` | Fetch current user details |
| **POST** | `/api/users/apply-theater-owner` | Submit a request to upgrade to Theater Owner |

#### Browsing (Movies, Theaters, Shows, Cities)
| Method | Endpoint | Description |
| :--- | :--- | :--- |
| **GET** | `/api/user/movies` | Fetch all active movies (filterable by city) |
| **GET** | `/api/user/movies/trending` | Fetch top trending movies |
| **GET** | `/api/user/movies/search` | Fast search for movies |
| **GET** | `/api/user/movies/filter` | Filter by genres, language, etc. |
| **GET** | `/api/user/movies/:id/languages` | Fetch available languages for a specific movie |
| **GET** | `/api/user/movies/:id` | Get movie details |
| **GET** | `/api/user/theaters/:id` | Get theater info |
| **GET** | `/api/user/theaters/:id/shows`| Get shows available at a theater |
| **GET** | `/api/user/shows/:id/seats` | Get seat availability map for a show |
| **GET** | `/api/user/cities` | Fetch available cities list |

#### Booking & Payments
| Method | Endpoint | Description |
| :--- | :--- | :--- |
| **POST** | `/api/user/shows/:id/lock-seats`| Temporarily lock seats during checkout |
| **POST** | `/api/user/bookings/:id/create-booking`| Confirm locked seats |
| **POST** | `/api/user/bookings/:id/create-payment`| Process payment for a booking |
| **POST** | `/api/user/payments/webhook` | Webhook to handle async payment notifications |
| **POST** | `/api/user/bookings/:id/cancel` | Cancel an active booking |

#### Reviews
| Method | Endpoint | Description |
| :--- | :--- | :--- |
| **GET** | `/api/user/reviews/movies/:movieId/reviews` | View all reviews for a movie |
| **POST** | `/api/user/reviews/movies/:movieId/reviews` | Write a movie review |
| **GET** | `/api/user/reviews/movies/:movieId/reviews/me` | Get the logged-in user's review for a movie |
| **PATCH**| `/api/user/reviews/reviews/:reviewId` | Edit a specific review |
| **DELETE**| `/api/user/reviews/reviews/:reviewId` | Delete a specific review |

---

### 🛡️ Admin Routes (`/api/admin`)
*Endpoints requiring the `ADMIN` role for platform management.*

#### Movies Management
| Method | Endpoint | Description |
| :--- | :--- | :--- |
| **GET** | `/api/admin/movies` | List all movies |
| **POST** | `/api/admin/movies` | Add a new movie |
| **GET** | `/api/admin/movies/:id` | Get specific movie details |
| **PATCH**| `/api/admin/movies/:id` | Edit a movie |
| **DELETE**| `/api/admin/movies/:id` | Delete a movie |
| **POST** | `/api/admin/movies/:id/languages` | Bind language to movie |
| **DELETE**| `/api/admin/movies/:id/language`| Unbind language from movie |
| **POST** | `/api/admin/movies/:id/genres` | Bind genre to movie |
| **DELETE**| `/api/admin/movies/:id/genre`| Unbind genre from movie |
| **POST** | `/api/admin/movies/:id/cities` | Bind city to movie |
| **DELETE**| `/api/admin/movies/:id/city`| Unbind city from movie |

#### Metadata Management (Languages, Genres, Cities)
| Method | Endpoint | Description |
| :--- | :--- | :--- |
| **GET** / **POST** | `/api/admin/languages` | List / Add languages |
| **DELETE**| `/api/admin/languages/:id` | Delete a language |
| **GET** / **POST** | `/api/admin/genres` | List / Add genres |
| **DELETE**| `/api/admin/genres/:id` | Delete a genre |
| **GET** / **POST** | `/api/admin/cities` | List / Add cities |
| **PATCH**| `/api/admin/cities/:id/name` | Edit a city's name |
| **PATCH**| `/api/admin/cities/:id/status` | Enable/Disable a city |

#### Approvals & Platform Overviews
| Method | Endpoint | Description |
| :--- | :--- | :--- |
| **GET** | `/api/admin/theater-owner-requests/requests`| View pending applications |
| **PATCH** | `/api/admin/theater-owner-requests/requests/:id`| Approve/Reject applications |
| **GET** | `/api/admin/users` | View user distributions |
| **GET** | `/api/admin/theater-owners` | View theater owner distributions |
| **PATCH** | `/api/admin/user/:id/status` | Update a user's status (suspend, etc.) |
| **GET** | `/api/admin/theaters` | List all theaters across the platform |
| **PATCH** | `/api/admin/theaters/:id` | Update theater status/details |
| **GET** | `/api/admin/bookings-payments/bookings` | View overall platform bookings |
| **GET** | `/api/admin/bookings-payments/:id/bookings` | View specific user's/show's bookings |
| **GET** | `/api/admin/bookings-payments/payments` | View overall platform payments |
| **GET** | `/api/admin/bookings-payments/revenue` | Platform-wide revenue statistics |

> Note: Admin review routes (`routes/Admin/reviews.js`) exist in the codebase but are currently unmounted in `server.js`.

---

### 🎭 Theater Owner Routes (`/api/theater-owner`)
*Endpoints requiring the `THEATER_OWNER` role, meant for managing physical inventory.*

#### Theaters, Screens & Seats
| Method | Endpoint | Description |
| :--- | :--- | :--- |
| **GET** | `/api/theater-owner/theaters` | List owned theaters |
| **POST** | `/api/theater-owner/theaters` | Create a new theater |
| **PATCH** | `/api/theater-owner/theaters/:id` | Update specific theater details |
| **GET** | `/api/theater-owner/theaters/:id/screens`| Manage screens in a theater |
| **POST** | `/api/theater-owner/theaters/:id/screens`| Add a new screen to a theater |
| **PATCH** | `/api/theater-owner/screens/:id` | Update screen details |
| **GET** | `/api/theater-owner/screens/:id/seats` | Get seat layouts for a screen |
| **POST** | `/api/theater-owner/screens/:id/seats` | Generate seating layouts |
| **PATCH** | `/api/theater-owner/seats/:id` | Edit specific seat details |
| **DELETE**| `/api/theater-owner/seats/:id` | Remove a seat |

#### Shows & Bookings Matrix
| Method | Endpoint | Description |
| :--- | :--- | :--- |
| **GET** | `/api/theater-owner/shows` | View current shows |
| **POST** | `/api/theater-owner/shows` | Schedule a new show |
| **PATCH** | `/api/theater-owner/shows/:id` | Edit show details |
| **PATCH** | `/api/theater-owner/shows/:id/cancel` | Cancel an active show |
| **PATCH** | `/api/theater-owner/shows/:id/price` | Dynamically update ticket prices |
| **GET** | `/api/theater-owner/shows/:id/bookings`| View all bookings for a show |
| **GET** | `/api/theater-owner/bookings/:bookingId`| View specific booking details |
| **GET** | `/api/theater-owner/revenue` | Theater-specific revenue reports |

---
*Built automatically based on deep source-code analysis.*
