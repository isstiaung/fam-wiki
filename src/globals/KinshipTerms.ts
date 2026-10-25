import type { GlobalConfig } from 'payload'

import { adminOnly, authenticated } from '@/access'

const KEY = /^([mf]:)?(e|y)?(F|M|P|S|D|C|H|W|Sp|B|Z|Sib)(\.(e|y)?(F|M|P|S|D|C|H|W|Sp|B|Z|Sib))*(\|[ey])?$/

/**
 * Family-specific relationship names that replace the built-in tables in
 * src/lib/family/kinship/terms.ts — e.g. "our family says Ammamma, not Paati".
 */
export const KinshipTerms: GlobalConfig = {
  slug: 'kinship-terms',
  label: 'Kinship terms',
  access: { read: authenticated, update: adminOnly },
  admin: {
    description:
      'Override how a relationship is named in a language. The key describes the relationship from the viewer: ' +
      'F father, M mother, S son, D daughter, H husband, W wife, B brother, Z sister, with e/y for elder/younger ' +
      '(F.eB = father’s elder brother, M.M = mother’s mother, M.B.D = mother’s brother’s daughter). ' +
      'Admins see the key under each label on person pages.',
  },
  fields: [
    {
      name: 'overrides',
      type: 'array',
      fields: [
        {
          type: 'row',
          fields: [
            {
              name: 'language',
              type: 'select',
              required: true,
              options: [
                { label: 'English', value: 'en' },
                { label: 'Tamil', value: 'ta' },
                { label: 'Telugu', value: 'te' },
                { label: 'Hindi', value: 'hi' },
              ],
            },
            {
              name: 'key',
              type: 'text',
              required: true,
              validate: (value: string | null | undefined) =>
                (value && KEY.test(value)) || 'Use a key like M.M, F.eB or m:F.Z.S|e',
            },
            { name: 'native', type: 'text', required: true, label: 'Term (own script)' },
            { name: 'latin', type: 'text', label: 'Romanised (optional)' },
          ],
        },
      ],
    },
  ],
}
