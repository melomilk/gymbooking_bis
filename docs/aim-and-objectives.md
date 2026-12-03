# Aim and objectives

## Problem and users

Gym members who book group classes (Yoga, Pilates, HIIT, Spinning, Zumba) by phone or at the front desk cannot see how many places are left, and classes get overbooked or double-booked. Gym staff check memberships and record attendance by hand, which makes mistakes easy and no-shows hard to track.

**Users:** members, trainers, receptionists and admins of a gym chain with several branches.

## Aim

To build a web system where gym members book group classes online and the system itself enforces capacity, membership and cancellation rules and records attendance.

## Objectives

Each objective can be checked in the running system.

| # | Objective | Requirement | How to check |
|---|---|---|---|
| 1 | A member can book a class, and the booking is rejected when the class is full, already booked, or the membership is suspended or expired. | FR-01, FR-02 | Book a full class or the same class twice: an error is shown. |
| 2 | A member can cancel for free until 3 hours before the class; a later cancellation asks for confirmation and forfeits the fee. | FR-06 | Cancel a class that starts in less than 3 hours: a confirmation appears. |
| 3 | All interface text is available in Kazakh, English and Russian. | FR-07 | Switch the language in the header. |
| 4 | An admin can create, edit and cancel classes and manage trainers, branches, rooms and members in an admin panel. | FR-09 | Log in as admin, open the Admin panel. |
| 5 | Attendance is recorded by NFC check-in, and each role (Member, Trainer, Receptionist, Admin) sees only its own pages and data. | FR-10 | Check in a booking; log in as a member and open `/admin`: access is denied. |
