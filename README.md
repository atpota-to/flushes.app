# Flushes

A React/Next.js application that allows users to login with their Bluesky account and set a status update with a custom lexicon schema called `im.flushing.right.now`.

## Features

- Bluesky OAuth authentication
- Custom lexicon schema for status updates
- Emoji selection 
- Responsive design
- Feed of all users' flushing status updates

## Tech Stack

- Next.js
- React
- TypeScript
- Bluesky AT Protocol
- Supabase (for feed storage)
- WebSockets (for firehose connection)

## Local Development

1. Clone the repository
2. Install dependencies:

```bash
npm install
```

3. Create a `.env.local` file based on `.env.example` and add your Supabase credentials

4. Start the development server:

```bash
npm run dev
```

5. Open [http://localhost:3000](http://localhost:3000) in your browser

### Where the feed data comes from

This repo does not ingest the firehose. Records are written to the
`flushing_records` table by a shared AT Protocol firehose consumer maintained
outside this project, which feeds several apps from one subscription. This app
only reads that table.

A `scripts/firehose-worker.mjs` used to live here. It was a second, unrun
implementation of that same job — no deploy configuration anywhere in the repo,
just this README telling you to "run it on a server" — and it has been removed
rather than left to look load-bearing.

Two consequences worth knowing:

- Ingest-side fixes belong in the shared consumer, not here.
- The app treats everything in `flushing_records` as untrusted input, because
  the write path is not this codebase's to control. `created_at` in particular
  is copied from the record body, which is whatever the author's client wrote;
  `get_flushing_stats()` falls back to `indexed_at` for implausible values.

The browser also subscribes to Jetstream directly (`src/lib/jetstream.ts`) so
the feed updates live. That is a read-side convenience layered on top of the
initial HTTP fetch, not an ingest path — nothing it receives is persisted.

## Deployment

This application is designed to be deployed on Vercel with the domain `flushing.im`.

For production deployment:

1. Update the OAuth redirect URLs in both code and the Bluesky developer settings
2. Make sure the client metadata file is accessible at `https://flushing.im/oauth-client-metadata.json`
3. Deploy the application to Vercel

## Custom Lexicon Schema

This application uses a custom lexicon schema called `im.flushing.right.now` with the following structure:

```json
{
  "$type": "im.flushing.right.now",
  "text": "String - The status text",
  "emoji": "String - A single emoji character",
  "createdAt": "String - ISO timestamp"
}
```

## License

MIT