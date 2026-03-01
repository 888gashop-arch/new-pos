# Peso POS System

A full-featured Point of Sale (POS) system built with React, Node.js, SQLite, and Supabase.

## Features

- **Point of Sale Interface**: Fast product search, cart management, and checkout.
- **Inventory Management**: Add, edit, and delete products with barcode support.
- **Sales Dashboard**: Real-time sales tracking and low stock alerts.
- **User Authentication**:
  - **Local Auth**: Default admin login (`admin` / `admin123`).
  - **Supabase Auth**: Optional cloud-based authentication with email verification.
- **Printing**: Receipt and report printing support.

## Getting Started

### Prerequisites

- Node.js (v18 or higher)
- npm or yarn

### Installation

1.  Clone the repository.
2.  Install dependencies:
    ```bash
    npm install
    ```
3.  Set up environment variables:
    - Copy `.env.example` to `.env`.
    - (Optional) Add your Supabase URL and Anon Key to enable cloud auth.

### Running the App

Start the development server:

```bash
npm run dev
```

The app will be available at `http://localhost:3000`.

## Database

The application uses a local SQLite database (`pos.db`). This file is automatically created on the first run.

## License

MIT
