# Highly Succeed Employee & Inventory Management System

A responsive React and TypeScript interface prototype for coordinating employee records, attendance, leave, onboarding, inventory, suppliers, payroll, reports, resources, and role-aware administration.

[Read the full portfolio case study](https://webfolio-dm.vercel.app/work/highly-succeed)

![Employee management interface](https://webfolio-dm.vercel.app/projects/highly-succeed/safe/employee-management.webp)

## Overview

The project explores how one operational interface can connect twelve related modules while keeping navigation, status, and actions understandable across four user roles. It is presented publicly as reviewable front-end work from Drix Molina's current Web Developer experience at Highly Succeed Inc.

## Demonstrated workflows

- Authentication and role-aware navigation
- Employee records, search, status, and onboarding
- Attendance and timekeeping
- Leave requests and approvals
- Inventory and supplier records
- Payroll and company resources
- Reports, exports, audit views, and administration
- Responsive desktop, tablet, and mobile layouts
- Light and dark themes

## Role views

- Super administrator
- HR manager
- Department head
- Employee

## My contribution

- Built responsive React interfaces and reusable workflow patterns
- Developed employee record, onboarding, search, and status experiences
- Implemented attendance, timekeeping, and leave approval views
- Refined inventory, reporting, and role-aware administration interfaces
- Tested responsive behavior and cross-module interaction states

## Architecture

This repository is a client-side single-page prototype:

- React and TypeScript component architecture
- Vite development and production builds
- Tailwind CSS design tokens and responsive utilities
- Recharts for dashboard visualization
- Lucide React icons
- Static in-memory records used to demonstrate workflows

Production services, databases, private APIs, and company credentials are not included.

## Privacy and demonstration data

All names, email addresses, phone numbers, passwords, salary figures, suppliers, and IP addresses in this public repository are fabricated demonstration data. They are not real employee records or live credentials. Portfolio screenshots use an additional sanitized set with identities and passwords obscured.

## Run locally

```bash
npm install
npm run dev
```

Create a production build with:

```bash
npm run build
```

## Limitations

- Data resets when the application reloads
- Authentication is simulated for role-view demonstration
- No production database, email, payroll, or identity provider is connected
- Buttons and exports demonstrate interface states and may not call a backend

These limitations are intentional so the public repository can demonstrate interface architecture without exposing private company systems.

## Design reference

The original interface direction began from a [Figma design source](https://www.figma.com/design/cs1b5yceclVUJ1b2unQGF7/Enterprise-Employee-Management-System) and was developed into the responsive prototype in this repository.

## Related links

- [Portfolio](https://webfolio-dm.vercel.app/)
- [Case study](https://webfolio-dm.vercel.app/work/highly-succeed)
- [Drix Molina on LinkedIn](https://www.linkedin.com/in/drix-molina-a1ba62321/)
