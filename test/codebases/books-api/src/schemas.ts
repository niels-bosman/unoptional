import { z } from 'zod'

/** The body of `POST /books`. Clients outside this repository send it. */
export const NewBook = z.object({
	title: z.string(),
	isbn: z.string().optional(), // kept: schemas describe outside input, so they are only checked with --schemas
})

export type NewBook = z.infer<typeof NewBook>
