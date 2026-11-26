<div align="center">

<img src="frontend/src/assets/logo.png" alt="IoT-app logo" width="120" />

# IoT-app

**IoT water motor control: remote monitoring, scheduling and real-time alerts for your water pumps.**

<p>
  <img src="https://img.shields.io/badge/platform-Android%20%7C%20iOS-0A2240?style=flat-square" alt="Platform: Android | iOS" />
  <img src="https://img.shields.io/badge/license-MIT-1565C0?style=flat-square" alt="License: MIT" />
  <img src="https://img.shields.io/badge/React%20Native-0.84-61DAFB?style=flat-square&logo=react&logoColor=white" alt="React Native" />
  <img src="https://img.shields.io/badge/Node.js-Express-339933?style=flat-square&logo=nodedotjs&logoColor=white" alt="Node.js and Express" />
  <img src="https://img.shields.io/badge/Firebase-Firestore%20%7C%20FCM-FFCA28?style=flat-square&logo=firebase&logoColor=black" alt="Firebase" />
</p>

<p>
  <a href="#features">Features</a> &nbsp;|&nbsp;
  <a href="#tech-stack">Tech Stack</a> &nbsp;|&nbsp;
  <a href="#getting-started">Getting Started</a> &nbsp;|&nbsp;
  <a href="#project-structure">Project Structure</a> &nbsp;|&nbsp;
  <a href="#license">License</a>
</p>

</div>

---

<details>
<summary><strong>Table of Contents</strong></summary>

- [Overview](#overview)
- [At a Glance](#at-a-glance)
- [Features](#features)
  - [Mobile Application (React Native)](#mobile-application-react-native)
  - [Backend (Node.js & Firebase)](#backend-nodejs--firebase)
- [Tech Stack](#tech-stack)
- [Getting Started](#getting-started)
  - [Prerequisites](#prerequisites)
  - [Installation](#installation)
  - [Running the Application](#running-the-application)
- [Project Structure](#project-structure)
- [Contributors](#contributors)
- [License](#license)

</details>

## Overview

**IoT-app** is a comprehensive IoT-based water motor control system designed to provide users with remote monitoring and management capabilities for their water pumps. The platform allows users to control their motors, set schedules, and receive real-time notifications about motor status and water levels.

## At a Glance

| Area | What it covers | Details |
| --- | --- | --- |
| User Authentication | Secure login and registration using Firebase Authentication | [View](#user-authentication) |
| Motor Management | Link, rename and unlink motors | [View](#motor-management) |
| Real-time Control | Manual ON/OFF, timer runs and recurring schedules | [View](#real-time-control) |
| Status Monitoring | Live ON/OFF status, tank water level, online status | [View](#status-monitoring) |
| Notifications | Push notifications and in-app alerts | [View](#notifications) |
| RESTful API | Endpoints for all motor and user management operations | [View](#restful-api) |
| Firebase Integration | Firestore storage and sync, FCM push delivery | [View](#firebase-integration) |
| Scheduler Service | Background check every 5 seconds for scheduled operations | [View](#scheduler-service) |
| Tech Stack | Frontend and backend technologies | [View](#tech-stack) |
| Getting Started | Prerequisites, installation and running locally | [View](#getting-started) |

<p align="right"><a href="#iot-app">Back to top</a></p>

## Features

### Mobile Application (React Native)

#### User Authentication

Secure login and registration using Firebase Authentication.

#### Motor Management

| Action | Description |
| --- | --- |
| **Link Motor** | Connect new motors using a unique hex code. |
| **Rename Motor** | Customize the name of linked motors for easy identification. |
| **Unlink Motor** | Disconnect motors from the account. |

#### Real-time Control

| Mode | Description |
| --- | --- |
| **Manual Control** | Turn motors ON or OFF remotely. |
| **Timer Control** | Set a specific duration for the motor to run. |
| **Scheduled Control** | Create recurring schedules for automatic operation. |

#### Status Monitoring

| Indicator | Description |
| --- | --- |
| **Live Status** | View the current ON/OFF status of the motor. |
| **Water Level** | Monitor the water level in the tank. |
| **Online Status** | Track if the motor is currently connected to the network. |

#### Notifications

| Type | Description |
| --- | --- |
| **Push Notifications** | Receive alerts for motor status changes (ON/OFF), low water levels, and timer completions. |
| **In-App Alerts** | Real-time notifications within the application. |

### Backend (Node.js & Firebase)

#### RESTful API

Provides endpoints for all motor and user management operations.

#### Firebase Integration

| Service | Role |
| --- | --- |
| **Firestore** | Used for real-time data synchronization and storage of motor states, schedules, and user data. |
| **Firebase Cloud Messaging (FCM)** | Used to send push notifications to mobile devices. |

#### Scheduler Service

A background service that runs every 5 seconds to check for scheduled motor operations and execute them at the appropriate time.

<p align="right"><a href="#iot-app">Back to top</a></p>

## Tech Stack

<table>
<tr>
<th>Frontend</th>
<th>Backend</th>
</tr>
<tr>
<td valign="top">

| Concern | Technology |
| --- | --- |
| Framework | React Native |
| Language | JavaScript |
| Styling | Styled Components |
| Navigation | React Navigation |
| State Management | React Hooks |
| Notifications | Firebase Cloud Messaging (FCM) |

</td>
<td valign="top">

| Concern | Technology |
| --- | --- |
| Runtime | Node.js |
| Framework | Express.js |
| Database | Firebase Firestore |
| Authentication | Firebase Authentication |
| Notifications | Firebase Cloud Messaging (FCM) |
| Scheduling | Node-cron (via Scheduler Service) |

</td>
</tr>
</table>

<p align="right"><a href="#iot-app">Back to top</a></p>

## Getting Started

### Prerequisites

| Requirement | Notes |
| --- | --- |
| Node.js | v14 or higher |
| npm | |
| Firebase Account | |
| Android Studio | For Android development |
| Xcode | For iOS development |

### Installation

<details>
<summary><strong>Backend setup</strong></summary>

1. Navigate to the backend directory:
   ```bash
   cd backend
   ```
2. Install dependencies:
   ```bash
   npm install
   ```
3. Configure Firebase:
   - Download your `serviceAccountKey.json` from the Firebase Console.
   - Place it in the `backend` directory.
   - Ensure the `FIREBASE_SERVICE_ACCOUNT` environment variable is set or the file is correctly referenced.
4. Create your environment file and set `JWT_SECRET`:
   ```bash
   cp .env.example .env
   ```

</details>

<details>
<summary><strong>Frontend setup</strong></summary>

1. Navigate to the frontend directory:
   ```bash
   cd frontend
   ```
2. Install dependencies:
   ```bash
   npm install
   ```
3. Configure Firebase:
   - Follow the standard React Native Firebase setup instructions.
   - Ensure `google-services.json` (Android) and `GoogleService-Info.plist` (iOS) are placed in the respective platform directories.
4. Point the app at your backend:
   ```bash
   cp .env.example .env
   ```
5. (Release builds only) Put your signing config in `~/.gradle/gradle.properties`, not in the repo:
   ```properties
   IOTAPP_STORE_FILE=iotapp-release.keystore
   IOTAPP_KEY_ALIAS=iotapp-alias
   IOTAPP_STORE_PASSWORD=...
   IOTAPP_KEY_PASSWORD=...
   ```

</details>

### Running the Application

<details>
<summary><strong>Run commands</strong></summary>

| Part | Command | Result |
| --- | --- | --- |
| Backend | `cd backend && npm start` | The server will start on `http://localhost:3000`. |
| Frontend | `cd frontend && npm start` | This will start the Metro bundler and run the app on your emulator or physical device. |

</details>

<p align="right"><a href="#iot-app">Back to top</a></p>

## Project Structure

```
IoT-app/
├── backend/                # Node.js backend
│   ├── routes/             # API routes
│   ├── services/           # Business logic and Firebase interactions
│   ├── schemas/            # Data validation schemas
│   └── index.js            # Entry point
├── frontend/               # React Native frontend
│   ├── src/
│   │   ├── components/     # Reusable UI components
│   │   ├── features/       # Feature-specific screens and logic
│   │   ├── services/       # API service layer
│   │   └── navigation/     # Navigation setup
│   ├── android/            # Android native code
│   └── ios/                # iOS native code
├── LICENSE               # MIT License
├── arduino.md              # Arduino device firmware sketch
└── README.md               # Project documentation
```

<p align="right"><a href="#iot-app">Back to top</a></p>

## Contributors

- [Harprosad Mandal](https://github.com/prasodium)

<p align="right"><a href="#iot-app">Back to top</a></p>

## License

This project is licensed under the MIT License - see the [LICENSE](LICENSE) file for details.

<p align="right"><a href="#iot-app">Back to top</a></p>
