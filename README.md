# ElternPortal API Client 📚

This library provides an easy-to-use interface for interacting with the ElternPortal system, a platform for school-parent communication in Germany.

> [!IMPORTANT]
> **This project is unofficial.** It is not made by, affiliated with, or endorsed by art soft and more GmbH, the company behind ElternPortal and InfoPortal.
>
> This library connects to ElternPortal and InfoPortal with **internal, undocumented APIs**. These APIs are not official, not supported, and can change at any time without notice. The library can stop working when art soft and more GmbH changes the platform.
>
> Use this project at your own risk and follow the terms of use of your school's ElternPortal.

## Features 🌟

- **Authentication**: Securely log in to the ElternPortal system
- **Kid Management**: Set and retrieve information about children linked to the account
- **School Information**: Fetch various details about the school
- **Announcements**: Get updates from the school's bulletin board (Schwarzes Brett)
- **Calendar**: Retrieve school events and schedules
- **Parent Letters**: Access and download parent letters (Elternbriefe)
- **Lost and Found**: View items in the lost and found section
- **Exam Schedules**: Get the dates of upcoming exams
- **Substitute Plan**: Check for changes of the timetable 

## Installation 💻

```bash
bun add @philippdormann/elternportal-api
```

## Usage 🚀

### Initializing the Client

```typescript
import { getElternportalClient } from "@philippdormann/elternportal-api";

const client = await getElternportalClient({
  short: "schoolcode",
  username: "your_username",
  password: "your_password",
  kidId: 0, // Optional
});
```

### Available Methods

#### Get Kids 👨‍👩‍👧‍👦

```typescript
const kids = await client.getKids();
```

#### Get School Information 🏫

```typescript
const schoolInfo = await client.getSchoolInfos();
```

#### Get Bulletin Board (Schwarzes Brett) 📌

```typescript
const posts = await client.getSchwarzesBrett(includeArchived);
```

#### Get School Calendar (Termine) 📅

```typescript
const events = await client.getTermine(fromDate, toDate);
```

#### Get Timetable 🕒

```typescript
const timetable = await client.getStundenplan();
```

#### Get Lost and Found Items 🧦

```typescript
const lostItems = await client.getFundsachen();
```

#### Get Parent Letters 📬

```typescript
const letters = await client.getElternbriefe();
```

#### Download Files 📁

```typescript
const bulletinFile = await client.getSchwarzesBrettFile(fileId);
const letterFile = await client.getElternbrief(letterId);
```

#### Get exam schedule 📆

```typescript
const examSchedule = await client.getSchulaufgabenplan();
```

#### Get substitute plan 🔄

```typescript
const substitutePlan = await client.getVertretungsplan();
```

## Types 📝

The library includes TypeScript definitions for various data structures:

- `SchoolInfo`
- `Termin` (Calendar Event)
- `Elternbrief` (Parent Letter)
- `SchwarzesBrettBox` (Bulletin Board Item)
- `ElternportalFile`
- `Vertretungsplan`
