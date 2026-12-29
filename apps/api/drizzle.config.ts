// Used by `npm run db:generate`, which fetches drizzle-kit on demand.
export default { dialect: 'postgresql', schema: './src/db/schema.ts', out: './migrations' };
