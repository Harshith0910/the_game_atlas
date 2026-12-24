# 🎮 Game Atlas

### Your next single-player adventure starts here.

**Game Atlas** is a curated discovery platform built for PC gamers who care about great stories, unforgettable worlds, and meaningful gameplay experiences.

Bringing game ratings, player reviews, playtime statistics, and franchise information together in one place — so you can spend less time searching and more time playing.

---

## ✨ What is Game Atlas?

Thousands of PC games exist. Finding the right one isn't always easy.

Game Atlas aims to make that experience simpler by bringing information from multiple gaming platforms into a single, immersive catalogue focused on **single-player and story-driven games**.

Whether you're looking for a critically acclaimed masterpiece, a hidden gem, a short weekend campaign, or your next 100-hour obsession — there's an adventure waiting to be discovered.

## 🚀 Features

- **Curated Game Catalogue** — Explore thousands of PC games, with a focus on single-player and story-driven experiences.
- **Multi-Platform Ratings** — Bring together ratings and review information from sources including IGDB, Steam, OpenCritic, and Metacritic.
- **Player Reviews** — Explore positive and negative Steam player reviews, with spoiler-aware text handling.
- **AI-Powered Review Insights** — Get concise summaries of player sentiment through AI-assisted review analysis.
- **Time to Beat** — Check estimated completion times, from the main story to 100% completion.
- **Franchise Discovery** — Explore connected games across major franchises and collections.
- **Advanced Discovery** — Find games using release years, genres, tags, playtime, ratings, and other filters.
- **Interactive Galaxy Interface** — Navigate a visually immersive game-discovery experience.

## 🛠️ Built With

| Technology | Purpose |
|---|---|
| JavaScript / Node.js | Application logic and backend |
| SQLite | Local game catalogue and cached data |
| HTML / CSS | Frontend interface |
| IGDB API | Game metadata and ratings |
| Steam API | Player reviews and rating statistics |
| OpenCritic | Critical reception |
| Gemini API | AI-assisted review summaries |

## 📊 The Catalogue

Game Atlas is built around a substantial game database, with thousands of entries and an emphasis on story-focused titles.

The catalogue includes:
- Game metadata and release information
- Community rating statistics
- Steam integration
- Completion-time estimates
- Franchise relationships

*Catalogue size and available information may change as the database evolves.*

## ⚙️ Getting Started

### Prerequisites

- Node.js
- npm
- API credentials for the external services you intend to use

### Installation

```bash
# Clone the repository

# Enter the project directory
cd game-atlas

# Install dependencies
npm install
```

### Environment Configuration

Create a `.env` file in the project root and configure the API credentials required by the application.

Refer to the environment configuration in `src/env.js` for the expected variable names.

### Run Locally

```bash
node server.js
```

Open the local address printed by the server in your browser.

## 🗺️ Project Structure

```text
game-atlas/
├── data/           # SQLite database and overrides
├── public/         # Frontend, assets and logos
├── scripts/        # Database, sync and audit utilities
├── src/            # Backend modules and integrations
├── server.js       # Application server
├── package.json
└── .env
```

## 🎯 Project Vision

Game Atlas is built around one simple idea:

**Great games deserve to be discovered.**

The goal is to create a single destination where PC gamers can explore story-driven experiences, compare critical and community reception, understand the time investment, and discover their next favourite game.

Not another storefront. Not another endless list.

Just games worth playing.

---

## 🤝 Contributing

Suggestions, bug reports, and contributions are welcome.

If you have ideas that could make game discovery better, feel free to open an issue or submit a pull request.

## 📜 Disclaimer

Game Atlas is an independent project and is not affiliated with IGDB, Steam, OpenCritic, Metacritic, or their respective owners. All trademarks and game-related content belong to their respective owners.

---

<div align="center">

### 🎮 GAME ATLAS

**Discover. Explore. Play.**

*Made for the love of single-player gaming.*

</div>