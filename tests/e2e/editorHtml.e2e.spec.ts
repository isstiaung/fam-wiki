import { expect, test, type Page } from '@playwright/test'
import { convertMarkdownToLexical, editorConfigFactory } from '@payloadcms/richtext-lexical'
import { getPayload } from 'payload'

import config from '../../src/payload.config.js'
import { ADMIN, BASE, MEMBER, signedIn } from '../helpers/session'

// Needs the dev seed (`pnpm seed`). An article is text: HTML or an image
// written into it must never make the browser of whoever opens it (to read,
// or to edit) fetch an address the writer chose. Nothing here reaches the
// network: the addresses are on a reserved name, and the test answers them.

const NAME = 'E2e-editorhtml'
const BEACON = 'e2e-beacon.invalid'
const at = (file: string) => `http://${BEACON}/${file}`

/** Ordinary writing, which must keep working. */
const ORDINARY = [
  '# Early life',
  'Born in **Madurai**, see [the town](https://example.com/ok). 2 < 3 and 5 > 4, a<b>c.',
  'I <3 dosa, and <not a tag at all. What a day! [Wow!](https://example.com/wow!/page)',
]

/** The text, exactly as written, that must show as text. */
const AS_TEXT = [
  `<img src="${at('a.png')}">`,
  `<video src="${at('b.mp4')}"></video>`,
  `![photo](${at('e.png')})`,
  `![clip](${at('f.mp4')})`,
]

const ARTICLE = [
  ...ORDINARY,
  ...AS_TEXT,
  `inline <img src="${at('c.png')}"> html and <audio src="${at('d.mp3')}" autoplay></audio>`,
  `<div><img src="${at('g.png')}"></div>`,
  `<iframe src="${at('h.html')}"></iframe>`,
  `<!-- <img src="${at('i.png')}"> -->`,
  `<svg><image href="${at('j.png')}"/></svg>`,
  `<picture><source srcset="${at('k.png')}"><img src="${at('l.png')}"></picture>`,
  `<IMG SRC=${at('m.png')}>`,
  `text ![a](<${at('n.png')}> "t") and ![ b ]( ${at('o.png')} )`,
  `\\![escaped](${at('p.png')}) and !\\[half](${at('q.png')})`,
  `&lt;img src="${at('r.png')}"&gt; &#60;img src="${at('s.png')}"&#62;`,
  `| a | b |\n| - | - |\n| <img src="${at('t.png')}"> | ![t](${at('u.png')}) |`,
  `- <img src="${at('v.png')}">\n- ![w](${at('w.png')})`,
  `> <video src="${at('x.mp4')}" autoplay>`,
  `[![y](${at('y.png')})](https://example.com/z)`,
  '[CLICK](javascript:alert(document.domain)) and <a href="javascript:alert(1)">here</a>',
].join('\n\n')

/** Record (and refuse, so nothing leaves this machine) every request to the writer's addresses. */
async function watchBeacons(page: Page) {
  const seen: string[] = []
  await page.route(
    (url) => url.hostname === BEACON,
    (route) => {
      if (!seen.includes(route.request().url())) seen.push(route.request().url())
      return route.abort()
    },
  )
  return seen
}

const MEDIA = 'img, video, audio, iframe, object, embed, picture, source, svg image, link, style, script'

async function cleanUp() {
  const payload = await getPayload({ config })
  const people = await payload.find({ collection: 'people', where: { givenName: { equals: NAME } }, draft: true, limit: 50, depth: 0 })
  for (const person of people.docs) {
    await payload.delete({ collection: 'articles', where: { person: { equals: person.id } } })
    await payload.delete({ collection: 'people', id: person.id })
  }
}

test.describe('HTML and images written into an article', () => {
  let slug: string
  let personId: number

  test.beforeAll(async () => {
    await cleanUp()
    const payload = await getPayload({ config })
    const person = await payload.create({ collection: 'people', data: { givenName: NAME, gender: 'female', _status: 'published' } })
    slug = person.slug!
    personId = person.id
  })
  test.afterAll(cleanUp)

  test('load nothing for whoever opens the editor or the page, and stay as the text that was written', async ({ browser }) => {
    test.setTimeout(120_000)

    // A member's edit, waiting for review: stored as saveArticle stores what the form sends
    // (Markdown turned into rich text, a draft in the member's name).
    const payload = await getPayload({ config })
    const member = (await payload.find({ collection: 'users', where: { email: { equals: MEMBER.email } }, limit: 1 })).docs[0]
    const editorConfig = await editorConfigFactory.default({ config: await config })
    await payload.create({
      collection: 'articles',
      data: { person: personId, body: convertMarkdownToLexical({ editorConfig, markdown: ARTICLE }), submittedBy: member.id, _status: 'draft' },
      draft: true,
    })

    // An admin opens it in the editor.
    const admin = await signedIn(browser, ADMIN)
    const beacons = await watchBeacons(admin)
    await admin.goto(`${BASE}/p/${slug}/edit`)
    const markdown = admin.locator('input[name=markdown]')
    const editor = admin.locator('.editor-frame .bn-editor')
    await expect(editor.locator('[data-content-type=heading]')).toHaveText('Early life')
    // Nothing in it that loads anything, and nothing was asked for…
    await admin.waitForTimeout(1500)
    expect(beacons).toEqual([])
    expect(await editor.locator(MEDIA).count()).toBe(0)
    expect(await editor.locator('[data-content-type=image], [data-content-type=video], [data-content-type=audio], [data-content-type=file]').count()).toBe(0)
    // No link that runs script when followed.
    expect(await editor.locator('a[href^="javascript" i], a[href^="data:" i]').count()).toBe(0)
    // …and the editor shows it as text, with ordinary formatting intact.
    for (const text of AS_TEXT) await expect(editor.getByText(text, { exact: false }).first()).toBeVisible()
    await expect(editor.locator('strong')).toHaveText('Madurai')
    await expect(editor.locator('a[href="https://example.com/ok"]')).toHaveText('the town')
    await expect(editor.getByText('2 < 3 and 5 > 4, a<b>c.')).toBeVisible()
    await expect(editor.getByText('I <3 dosa, and <not a tag at all. What a day! Wow!')).toBeVisible()
    await expect(editor.locator('a[href="https://example.com/wow!/page"]')).toHaveText('Wow!')

    // Editing keeps the text as text: add a word and save.
    await editor.locator('[data-content-type=heading]').click()
    await admin.keyboard.press('End')
    await admin.keyboard.type(' again')
    await expect(markdown).toHaveValue(/# Early life again/)
    for (const text of AS_TEXT) await expect(markdown).toHaveValue(new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
    await expect(markdown).toHaveValue(/2 < 3 and 5 > 4, a<b>c\./)
    await expect(markdown).toHaveValue(/What a day! \[Wow!\]\(https:\/\/example\.com\/wow!\/page\)/)
    // A member's change was waiting, so the admin's goes to the queue with it; publish it from there.
    await admin.getByRole('button', { name: 'Send for review' }).click()
    await expect(admin).toHaveURL(new RegExp(`/p/${slug}\\?`))
    await admin.goto(`${BASE}/admin/review`)
    await admin.locator('tr', { hasText: `About ${NAME}` }).getByRole('button', { name: 'Publish' }).click()
    await expect(admin.getByText('Done: published')).toBeVisible()
    expect(beacons).toEqual([])
    await admin.goto(`${BASE}/p/${slug}`)

    // The page everyone reads: the same text, nothing loaded.
    const article = admin.locator('.article')
    await expect(article.locator('h1')).toHaveText('Early life again')
    for (const text of AS_TEXT) await expect(article.getByText(text, { exact: false }).first()).toBeVisible()
    await expect(article.getByText('2 < 3 and 5 > 4, a<b>c.')).toBeVisible()
    await admin.waitForTimeout(500)
    expect(await article.locator(MEDIA).count()).toBe(0)
    expect(await article.locator('a[href^="javascript" i], a[href^="data:" i]').count()).toBe(0)

    // And the editor again, on what was just saved.
    await admin.goto(`${BASE}/p/${slug}/edit`)
    await expect(editor.locator('[data-content-type=heading]')).toHaveText('Early life again')
    for (const text of AS_TEXT) await expect(editor.getByText(text, { exact: false }).first()).toBeVisible()
    await admin.waitForTimeout(1500)
    expect(await editor.locator(MEDIA).count()).toBe(0)
    expect(beacons).toEqual([])
    await admin.context().close()
  })
})
