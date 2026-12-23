# SmartQ – Digital Queue & Appointment Management System

SmartQ is a full-stack web application designed to eliminate physical waiting lines through real-time virtual token tracking, guaranteed time-slot appointments, and live multi-counter queue management.

* **Live Application:** https://smartq-1.ai.studio
* **Source Code:** https://github.com/vijayalakshmipokala/smartq-fullstack

---

## Key Features

* **Customer Portal:** Browse approved organizations (clinics, banks, salons, civic centers), join live queues remotely, book time-slot appointments, check in via venue QR code, and track queue position in real time.
* **Staff Console:** Manage active service counters, call next tokens, handle customer check-ins, and broadcast live queue updates across all connected clients.
* **Organization Admin Dashboard:** Configure venue branches, departments, service counters, and queue capacities.
* **Super Admin Console:** Oversee platform-wide venue approvals, user roles, system metrics, and security audit logs.
* **Real-Time Synchronization:** Instant token and counter updates powered by Socket.IO.

---

## Tech Stack

| Layer | Technology |
| :--- | :--- |
| **Frontend** | React, TypeScript, Tailwind CSS |
| **Backend** | Node.js, Express |
| **Real-Time Engine** | Socket.IO |
| **Database** | Google Cloud SQL for PostgreSQL |
| **ORM & Query Layer** | Drizzle ORM, `pg` |
| **Authentication & Security** | Custom server-side session tokens, `bcrypt` password hashing, Zod request validation, Role-Based Access Control (RBAC) |

---

## Database Architecture

SmartQ uses a relational PostgreSQL schema managed via Drizzle ORM with parameterized queries and atomic token numbering:

* `users` – Stores user profiles, hashed credentials, and assigned roles (`Customer`, `Staff`, `Org Admin`, `Super Admin`).
* `organizations`, `branches`, & `departments` – Hierarchical venue structure for multi-service organizations.
* `queues` – Active service queues, counter assignments, and operational status.
* `queue_tickets` & `appointments` – Real-time digital tokens and scheduled time-slot bookings.
* `notifications` & `audit_logs` – User alerts and administrative action tracking.

---

## Environment Variables

To run this project locally, create a `.env` file in the root directory and configure the following server-side variables:

| Variable | Description |
| :--- | :--- |
| `DATABASE_URL` | PostgreSQL connection string |
| `SESSION_SECRET` | Secret key used to sign server-side session tokens |
| `SUPER_ADMIN_EMAIL` | Email address for the initial Super Admin account |
| `SUPER_ADMIN_PASSCODE` | Passcode for claiming/signing into the Super Admin account |

---

## Local Setup & Installation

1. **Clone the repository:**
   ```bash
   git clone https://github.com/vijayalakshmipokala/smartq-fullstack.git
   cd smartq-fullstack

2. Install dependencies
    npm install

3. Configure environment variables:
  Copy .env.example to .env and fill in your PostgreSQL connection string and session secrets.

4. Start the development server:
  npm run dev

