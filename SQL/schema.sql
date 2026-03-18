--USERS
CREATE TABLE users (
    id SERIAL PRIMARY KEY,
    name TEXT NOT NULL,
    email TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('USER','THEATER_OWNER','ADMIN')) DEFAULT 'USER',
    account_status TEXT NOT NULL CHECK (account_status IN ('ACTIVE','SUSPENDED','BLOCKED')) DEFAULT 'ACTIVE',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
-- CITIES
CREATE TABLE cities(
    id SERIAL PRIMARY KEY,
    name TEXT UNIQUE NOT NULL,
    is_active BOOLEAN DEFAULT TRUE
);

CREATE INDEX idx_cities_name ON cities(name);

--MOVIES
CREATE TABLE movies(
    id SERIAL PRIMARY KEY,
    title TEXT NOT NULL,
    duration INT NOT NULL,
    release_date DATE NOT NULL,
    rating DECIMAL(3,1),
    rating_count INT NOT NULL DEFAULT 0,
    poster_url TEXT,
    description TEXT,
    CONSTRAINT chk_rating CHECK (rating >= 0 AND rating <= 10),
    CONSTRAINT chk_duration CHECK (duration > 0),
    is_active BOOLEAN DEFAULT TRUE,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);



-- Languages
CREATE TABLE languages (
    id SERIAL PRIMARY KEY,
    name TEXT UNIQUE NOT NULL
);

-- Genres
CREATE TABLE genres (
    id SERIAL PRIMARY KEY,
    name TEXT UNIQUE NOT NULL
);

-- Movie Language
CREATE TABLE movie_language (
    movie_id INT NOT NULL REFERENCES movies(id) ON DELETE CASCADE,
    language_id INT NOT NULL REFERENCES languages(id) ON DELETE CASCADE,
    PRIMARY KEY (movie_id, language_id)
);

CREATE INDEX idx_movie_language_movie ON movie_language(movie_id);
CREATE INDEX idx_movie_language_language ON movie_language(language_id);

-- Movie Genre
CREATE TABLE movie_genre (
    movie_id INT NOT NULL REFERENCES movies(id) ON DELETE CASCADE,
    genre_id INT NOT NULL REFERENCES genres(id) ON DELETE CASCADE,
    PRIMARY KEY (movie_id, genre_id)
);

CREATE INDEX idx_movie_genre_movie ON movie_genre(movie_id);
CREATE INDEX idx_movie_genre_genre ON movie_genre(genre_id);

-- MOVIE BY CITY
CREATE TABLE movie_city(
    movie_id INT NOT NULL REFERENCES movies(id) ON DELETE CASCADE,
    city_id INT NOT NULL REFERENCES cities(id) ON DELETE CASCADE,
    PRIMARY KEY (movie_id, city_id)
);

CREATE INDEX idx_movie_city_city ON movie_city(city_id);

-- movie reviews
CREATE TABLE movie_reviews (
    id SERIAL PRIMARY KEY,
    movie_id INT NOT NULL REFERENCES movies(id) ON DELETE CASCADE,
    user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,

    rating INT NOT NULL CHECK (rating BETWEEN 1 AND 10),
    review_text TEXT,

    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- one review per user per movie
CREATE UNIQUE INDEX unique_user_movie_review
ON movie_reviews(movie_id, user_id);

CREATE INDEX idx_movie_reviews_movie ON movie_reviews(movie_id);
CREATE INDEX idx_movie_reviews_user ON movie_reviews(user_id);


-- THEATERS
CREATE TABLE theaters (
    id SERIAL PRIMARY KEY,
    name TEXT NOT NULL,
    city_id INT NOT NULL REFERENCES cities(id) ON DELETE CASCADE,
    owner_id INT REFERENCES users(id),
    status TEXT NOT NULL CHECK (status IN ('PENDING','APPROVED','SUSPENDED','REJECTED')) DEFAULT 'PENDING',
    address TEXT
);

CREATE INDEX idx_theaters_city ON theaters(city_id);

CREATE TABLE theater_owner_requests (
    id SERIAL PRIMARY KEY,
    user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    status TEXT NOT NULL CHECK (status IN ('PENDING','APPROVED','REJECTED')),
    requested_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    reviewed_at TIMESTAMP,
    reviewed_by INT REFERENCES users(id)
);

CREATE UNIQUE INDEX idx_unique_pending_owner_request
ON theater_owner_requests(user_id)
WHERE status = 'PENDING';


-- SCREENS
CREATE TABLE screens (
    id SERIAL PRIMARY KEY,
    theater_id INT NOT NULL REFERENCES theaters(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    total_seats INT NOT NULL,
    is_active BOOLEAN DEFAULT TRUE
    
);

CREATE INDEX idx_screens_theater ON screens(theater_id);

--SEATS
CREATE TABLE seats (
    id SERIAL PRIMARY KEY,
    screen_id INT NOT NULL REFERENCES screens(id) ON DELETE CASCADE,
    seat_number TEXT NOT NULL,
    seat_type TEXT NOT NULL CHECK (seat_type IN ('REGULAR', 'PREMIUM', 'RECLINER'))
);

CREATE UNIQUE INDEX idx_seats_screen_number
ON seats(screen_id, seat_number);

-- -- SHOWS 
CREATE TABLE shows (
    id SERIAL PRIMARY KEY,
    movie_id INT NOT NULL REFERENCES movies(id) ON DELETE RESTRICT,
    screen_id INT NOT NULL REFERENCES screens(id) ON DELETE CASCADE,
    language_id INT NOT NULL REFERENCES languages(id) ON DELETE RESTRICT,
    show_time TIMESTAMP NOT NULL,
    duration_snapshot INT NOT NULL,
    price_regular INT NOT NULL CHECK (price_regular > 0),
    price_premium INT NOT NULL CHECK (price_premium > 0),
    price_recliner INT NOT NULL CHECK (price_recliner > 0),
    status TEXT NOT NULL CHECK (status IN ('SCHEDULED','CANCELLED','COMPLETED')) DEFAULT 'SCHEDULED',
    is_active BOOLEAN DEFAULT TRUE,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX idx_shows_movie ON shows(movie_id);
CREATE INDEX idx_shows_screen ON shows(screen_id);
CREATE INDEX idx_shows_time ON shows(show_time);
CREATE UNIQUE INDEX unique_screen_showtime_scheduled ON shows(screen_id, show_time) WHERE status = 'SCHEDULED';


--BOOKINGS
CREATE TABLE bookings (
    id SERIAL PRIMARY KEY,
    user_id INT NOT NULL REFERENCES users(id),
    show_id INT NOT NULL REFERENCES shows(id),
    booking_time TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    total_amount INT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('PENDING', 'CONFIRMED', 'CANCELLED','EXPIRED'))
);

CREATE INDEX idx_bookings_user ON bookings(user_id);
CREATE INDEX idx_bookings_show ON bookings(show_id);
CREATE INDEX idx_bookings_show_status
ON bookings(show_id, status);

-- SHOW SEATS (Seat inventory per show)
CREATE TABLE show_seats (
    show_id INT NOT NULL REFERENCES shows(id) ON DELETE CASCADE,
    seat_id INT NOT NULL REFERENCES seats(id) ON DELETE CASCADE,
    status TEXT NOT NULL CHECK (status IN ('AVAILABLE', 'LOCKED', 'BOOKED')),
    locked_by INT REFERENCES users(id) ON DELETE SET NULL,
    locked_until TIMESTAMP,
    PRIMARY KEY (show_id, seat_id)
);

CREATE INDEX idx_show_seats_show ON show_seats(show_id);
CREATE INDEX idx_show_seats_show_status ON show_seats(show_id, status);
CREATE INDEX idx_show_seats_status ON show_seats(status);

--BOOKING SEATS
CREATE TABLE booking_seats (
    booking_id INT NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
    seat_id INT NOT NULL REFERENCES seats(id) ON DELETE CASCADE,
    PRIMARY KEY (booking_id, seat_id)
);

--PAYMENTS
CREATE TABLE payments (
    id SERIAL PRIMARY KEY,
    booking_id INT NOT NULL REFERENCES bookings(id),
    user_id INT NOT NULL REFERENCES users(id),
    payment_method TEXT NOT NULL CHECK (payment_method IN ('UPI', 'CARD', 'NETBANKING')),
    amount INT NOT NULL,
    payment_time TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    status TEXT NOT NULL CHECK (status IN ('INITIATED','SUCCESS', 'FAILED'))
);
CREATE UNIQUE INDEX unique_active_payment ON payments(booking_id) WHERE status = 'INITIATED';
CREATE INDEX idx_payments_booking ON payments(booking_id);
