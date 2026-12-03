# Diagrams

## Use-case diagram

5 actors (Guest, Member, Trainer, Receptionist, Admin) and 23 use cases, taken from the pages and role checks in the code.

![Use-case diagram](use-case.png)

## ER diagram

The 9 core tables of 22 in total, with primary keys (PK), foreign keys (FK) and unique keys (UK), from `supabase/schema.sql`.

![ER diagram](er-diagram.png)

## Architecture

There is no separate backend server: the pages call Supabase directly, and the business rules run in PostgreSQL.

![Architecture](architecture.png)
