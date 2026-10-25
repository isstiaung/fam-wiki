import Anthropic from '@anthropic-ai/sdk'
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod'
import { z } from 'zod'

/**
 * Reads scanned documents and photos with Claude:
 * the text in its original script, its language, and a short description.
 * Results are stored on the Media record, labelled AI-generated and editable.
 * Off unless ANTHROPIC_API_KEY is set.
 */

export const Extraction = z.object({
  extracted_text: z
    .string()
    .describe('Every piece of readable text, exactly as written, in its original script. Empty if none.'),
  language: z.string().describe('Main language(s) of the text, e.g. "Tamil", "English, Tamil", or "none".'),
  description: z.string().describe('One or two plain sentences on what the photo or document shows.'),
})
export type Extraction = z.infer<typeof Extraction>

/** Image types the API reads; HEIC and others are skipped. */
const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'] as const
// The API's per-image limit. Phones can exceed it; without `sharp` on Workers
// we can't shrink here, so oversized photos are skipped for now.
const MAX_IMAGE_BYTES = 5 * 1024 * 1024
const MAX_PDF_BYTES = 32 * 1024 * 1024

export const extractionEnabled = () => Boolean(process.env.ANTHROPIC_API_KEY)

export function canExtract(mimeType: string | null | undefined, size: number | null | undefined) {
  if (!mimeType || !size) return false
  if (mimeType === 'application/pdf') return size <= MAX_PDF_BYTES
  return (IMAGE_TYPES as readonly string[]).includes(mimeType) && size <= MAX_IMAGE_BYTES
}

const PROMPT = `This file was added to a private family history wiki for an Indian family. Text may be in Tamil, Telugu, Hindi, Kannada, Malayalam or English, sometimes mixed, printed or handwritten.

- extracted_text: transcribe all readable text exactly as written, in its original script, keeping line breaks. Don't translate. Use an empty string if there is no text.
- language: the main language(s) of that text, or "none".
- description: one or two plain sentences describing what the photo or document shows, for someone searching the family archive later (for example "A black-and-white wedding photo of a couple outside a temple" or "A typed ration card issued in 1972"). Don't guess who the people are.`

export type BetaClient = Pick<Anthropic, 'beta'>

export async function extractFile(
  client: BetaClient,
  file: { data: Buffer; mimeType: string },
): Promise<Extraction | null> {
  const data = file.data.toString('base64')
  const fileBlock =
    file.mimeType === 'application/pdf'
      ? { type: 'document' as const, source: { type: 'base64' as const, media_type: 'application/pdf' as const, data } }
      : {
          type: 'image' as const,
          source: {
            type: 'base64' as const,
            media_type: file.mimeType as (typeof IMAGE_TYPES)[number],
            data,
          },
        }

  const response = await client.beta.messages.parse({
    model: 'claude-opus-5-5',
    max_tokens: 16000,
    // If a safety classifier declines, retry on Anthropic's recommended
    // fallback model server-side rather than failing the extraction.
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { effort: 'medium', format: betaZodOutputFormat(Extraction) },
    messages: [{ role: 'user', content: [fileBlock, { type: 'text', text: PROMPT }] }],
  })

  // The whole fallback chain declined; leave the file unprocessed.
  if (response.stop_reason === 'refusal') return null
  return response.parsed_output ?? null
}

let client: Anthropic | undefined
export const anthropic = () => (client ??= new Anthropic())
