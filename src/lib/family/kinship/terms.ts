/**
 * Kinship term tables, keyed by descriptor (see descriptor.ts):
 *   "F.eB"      father's elder brother
 *   "m:F.Z.S"   father's sister's son, when the viewer is male
 *   "F.B.S|e"   father's brother's son who is older than the viewer
 *
 * Every entry here is a starting point that needs checking by a native speaker
 * in the family — usage varies by region and community, and admins can
 * override any key per language. A missing key falls back to a plain-English
 * description, which is better than a wrong term.
 */

export const LANGUAGES = ['en', 'ta', 'te', 'hi'] as const
export type Language = (typeof LANGUAGES)[number]

export const LANGUAGE_NAMES: Record<Language, string> = {
  en: 'English',
  ta: 'தமிழ்',
  te: 'తెలుగు',
  hi: 'हिन्दी',
}

export interface Term {
  /** In the language's own script. */
  native: string
  /** Romanised, for relatives who can't read the script. Omitted for English. */
  latin?: string
}

export type TermTable = Record<string, Term>

const GROUPS: Record<string, string[]> = {
  par: ['F', 'M', 'P'],
  chi: ['S', 'D', 'C'],
  sib: ['B', 'Z', 'Sib'],
  sp: ['H', 'W', 'Sp'],
}

/** "{par}.F" → ["F.F", "M.F", "P.F"]; "{F,M}.B" → ["F.B", "M.B"]. */
function expand(pattern: string): string[] {
  const match = /\{([^}]+)\}/.exec(pattern)
  if (!match) return [pattern]
  const options = GROUPS[match[1]] ?? match[1].split(',')
  return options.flatMap((o) => expand(pattern.replace(match[0], o)))
}

function table(entries: [string | string[], string, string?][]): TermTable {
  const result: TermTable = {}
  for (const [patterns, native, latin] of entries) {
    for (const pattern of [patterns].flat()) {
      for (const key of expand(pattern)) result[key] = latin ? { native, latin } : { native }
    }
  }
  return result
}

const en = table([
  ['F', 'father'],
  ['M', 'mother'],
  ['P', 'parent'],
  ['S', 'son'],
  ['D', 'daughter'],
  ['C', 'child'],
  ['H', 'husband'],
  ['W', 'wife'],
  ['Sp', 'spouse'],
  ['B', 'brother'],
  ['Z', 'sister'],
  ['Sib', 'sibling'],
  ['{par}.F', 'grandfather'],
  ['{par}.M', 'grandmother'],
  ['{par}.P', 'grandparent'],
  ['{par}.{par}.F', 'great-grandfather'],
  ['{par}.{par}.M', 'great-grandmother'],
  ['{chi}.S', 'grandson'],
  ['{chi}.D', 'granddaughter'],
  ['{chi}.C', 'grandchild'],
  ['{par}.B', 'uncle'],
  ['{par}.Z.H', 'uncle'],
  ['{par}.Z', 'aunt'],
  ['{par}.B.W', 'aunt'],
  ['{par}.{par}.B', 'great-uncle'],
  ['{par}.{par}.Z', 'great-aunt'],
  ['{par}.{sib}.{chi}', 'cousin'],
  [['{sib}.S', '{sp}.{sib}.S'], 'nephew'],
  [['{sib}.D', '{sp}.{sib}.D'], 'niece'],
  ['{sp}.F', 'father-in-law'],
  ['{sp}.M', 'mother-in-law'],
  [['{sp}.B', '{sib}.H'], 'brother-in-law'],
  [['{sp}.Z', '{sib}.W'], 'sister-in-law'],
  ['{chi}.W', 'daughter-in-law'],
  ['{chi}.H', 'son-in-law'],
  ['{sp}.S', 'stepson'],
  ['{sp}.D', 'stepdaughter'],
  ['{par}.H', 'stepfather'],
  ['{par}.W', 'stepmother'],
])

const ta = table([
  ['F', 'அப்பா', 'Appa'],
  ['M', 'அம்மா', 'Amma'],
  ['S', 'மகன்', 'Magan'],
  ['D', 'மகள்', 'Magal'],
  ['H', 'கணவர்', 'Kanavar'],
  ['W', 'மனைவி', 'Manaivi'],
  ['eB', 'அண்ணா', 'Anna'],
  ['yB', 'தம்பி', 'Thambi'],
  ['eZ', 'அக்கா', 'Akka'],
  ['yZ', 'தங்கை', 'Thangai'],
  ['{F,M}.F', 'தாத்தா', 'Thatha'],
  ['{F,M}.M', 'பாட்டி', 'Paati'],
  ['{par}.{par}.F', 'கொள்ளுத் தாத்தா', 'Kollu thatha'],
  ['{par}.{par}.M', 'கொள்ளுப் பாட்டி', 'Kollu paati'],
  ['{F,M}.F.eB', 'பெரிய தாத்தா', 'Periya thatha'],
  ['{F,M}.F.yB', 'சின்ன தாத்தா', 'Chinna thatha'],
  [['F.eB', 'M.eZ.H'], 'பெரியப்பா', 'Periyappa'],
  [['F.yB', 'M.yZ.H'], 'சித்தப்பா', 'Chithappa'],
  [['F.eB.W', 'M.eZ'], 'பெரியம்மா', 'Periyamma'],
  [['F.yB.W', 'M.yZ'], 'சித்தி', 'Chithi'],
  ['F.Z', 'அத்தை', 'Athai'],
  [['M.B', 'F.Z.H'], 'மாமா', 'Maama'],
  ['M.B.W', 'மாமி', 'Maami'],
  // Cousins through a father's brother or a mother's sister are called as
  // siblings, by age relative to the viewer.
  [['F.B.S|e', 'M.Z.S|e'], 'அண்ணா', 'Anna'],
  [['F.B.S|y', 'M.Z.S|y'], 'தம்பி', 'Thambi'],
  [['F.B.D|e', 'M.Z.D|e'], 'அக்கா', 'Akka'],
  [['F.B.D|y', 'M.Z.D|y'], 'தங்கை', 'Thangai'],
  // Cousins through a father's sister or a mother's brother.
  ['F.Z.S', 'அத்தை மகன்', 'Athai magan'],
  ['F.Z.D', 'அத்தை மகள்', 'Athai magal'],
  ['M.B.S', 'மாமா மகன்', 'Maama magan'],
  ['M.B.D', 'மாமா மகள்', 'Maama magal'],
  [['m:F.Z.S', 'm:M.B.S'], 'மச்சான்', 'Machan'],
  [['f:F.Z.S|e', 'f:M.B.S|e'], 'அத்தான்', 'Athaan'],
  ['eB.W', 'அண்ணி', 'Anni'],
  [['{chi}.S'], 'பேரன்', 'Peran'],
  [['{chi}.D'], 'பேத்தி', 'Pethi'],
  [['S.W', 'm:Z.D', 'f:B.D'], 'மருமகள்', 'Marumagal'],
  [['D.H', 'm:Z.S', 'f:B.S'], 'மருமகன்', 'Marumagan'],
  ['{sp}.F', 'மாமனார்', 'Maamanaar'],
  ['{sp}.M', 'மாமியார்', 'Maamiyaar'],
  ['W.B', 'மச்சான்', 'Machan'],
  ['H.Z', 'நாத்தனார்', 'Naathanaar'],
  ['H.yB', 'கொழுந்தன்', 'Kozhundhan'],
])

const te = table([
  ['F', 'నాన్న', 'Nanna'],
  ['M', 'అమ్మ', 'Amma'],
  ['S', 'కొడుకు', 'Koduku'],
  ['D', 'కూతురు', 'Kuthuru'],
  ['H', 'భర్త', 'Bhartha'],
  ['W', 'భార్య', 'Bharya'],
  ['eB', 'అన్నయ్య', 'Annayya'],
  ['yB', 'తమ్ముడు', 'Thammudu'],
  ['eZ', 'అక్క', 'Akka'],
  ['yZ', 'చెల్లెలు', 'Chellelu'],
  ['{F,M}.F', 'తాతయ్య', 'Thathayya'],
  ['F.M', 'నానమ్మ', 'Nanamma'],
  ['M.M', 'అమ్మమ్మ', 'Ammamma'],
  [['F.eB', 'M.eZ.H'], 'పెదనాన్న', 'Pedananna'],
  [['F.yB', 'M.yZ.H'], 'బాబాయ్', 'Babai'],
  [['F.eB.W', 'M.eZ'], 'పెద్దమ్మ', 'Peddamma'],
  [['F.yB.W', 'M.yZ'], 'పిన్ని', 'Pinni'],
  [['F.Z', 'M.B.W'], 'అత్తయ్య', 'Attayya'],
  [['M.B', 'F.Z.H'], 'మామయ్య', 'Mamayya'],
  [['F.B.S|e', 'M.Z.S|e'], 'అన్నయ్య', 'Annayya'],
  [['F.B.S|y', 'M.Z.S|y'], 'తమ్ముడు', 'Thammudu'],
  [['F.B.D|e', 'M.Z.D|e'], 'అక్క', 'Akka'],
  [['F.B.D|y', 'M.Z.D|y'], 'చెల్లెలు', 'Chellelu'],
  [['F.Z.S|e', 'M.B.S|e'], 'బావ', 'Bava'],
  [['F.Z.D|e', 'M.B.D|e'], 'వదిన', 'Vadina'],
  [['m:F.Z.S|y', 'm:M.B.S|y'], 'బావమరిది', 'Bavamaridi'],
  [['m:F.Z.D|y', 'm:M.B.D|y'], 'మరదలు', 'Maradalu'],
  [['f:F.Z.S|y', 'f:M.B.S|y'], 'మరిది', 'Maridi'],
  ['eB.W', 'వదిన', 'Vadina'],
  ['eZ.H', 'బావ', 'Bava'],
  ['{chi}.S', 'మనవడు', 'Manavadu'],
  ['{chi}.D', 'మనవరాలు', 'Manavaralu'],
  ['S.W', 'కోడలు', 'Kodalu'],
  ['D.H', 'అల్లుడు', 'Alludu'],
  [['m:Z.S', 'f:B.S'], 'మేనల్లుడు', 'Menalludu'],
  [['m:Z.D', 'f:B.D'], 'మేనకోడలు', 'Menakodalu'],
  ['{sp}.F', 'మామగారు', 'Mamagaru'],
  ['{sp}.M', 'అత్తగారు', 'Attagaru'],
  ['W.B', 'బావమరిది', 'Bavamaridi'],
  ['W.yZ', 'మరదలు', 'Maradalu'],
  ['H.yB', 'మరిది', 'Maridi'],
  ['H.Z', 'ఆడపడుచు', 'Adapaduchu'],
])

const hi = table([
  ['F', 'पापा', 'Papa'],
  ['M', 'माँ', 'Maa'],
  ['S', 'बेटा', 'Beta'],
  ['D', 'बेटी', 'Beti'],
  ['H', 'पति', 'Pati'],
  ['W', 'पत्नी', 'Patni'],
  ['B', 'भाई', 'Bhai'],
  ['Z', 'बहन', 'Behen'],
  ['eB', 'भैया', 'Bhaiya'],
  ['eZ', 'दीदी', 'Didi'],
  ['F.F', 'दादा', 'Dada'],
  ['F.M', 'दादी', 'Dadi'],
  ['M.F', 'नाना', 'Nana'],
  ['M.M', 'नानी', 'Nani'],
  ['F.{F,M}.F', 'परदादा', 'Pardada'],
  ['F.{F,M}.M', 'परदादी', 'Pardadi'],
  ['M.{F,M}.F', 'परनाना', 'Parnana'],
  ['M.{F,M}.M', 'परनानी', 'Parnani'],
  ['F.eB', 'ताऊ', 'Tau'],
  ['F.eB.W', 'ताई', 'Tai'],
  ['F.yB', 'चाचा', 'Chacha'],
  ['F.yB.W', 'चाची', 'Chachi'],
  ['F.Z', 'बुआ', 'Bua'],
  ['F.Z.H', 'फूफा', 'Phupha'],
  ['M.B', 'मामा', 'Mama'],
  ['M.B.W', 'मामी', 'Mami'],
  ['M.Z', 'मौसी', 'Mausi'],
  ['M.Z.H', 'मौसा', 'Mausa'],
  ['F.B.S', 'चचेरा भाई', 'Chachera bhai'],
  ['F.B.D', 'चचेरी बहन', 'Chacheri behen'],
  ['M.B.S', 'ममेरा भाई', 'Mamera bhai'],
  ['M.B.D', 'ममेरी बहन', 'Mameri behen'],
  ['F.Z.S', 'फुफेरा भाई', 'Phuphera bhai'],
  ['F.Z.D', 'फुफेरी बहन', 'Phupheri behen'],
  ['M.Z.S', 'मौसेरा भाई', 'Mausera bhai'],
  ['M.Z.D', 'मौसेरी बहन', 'Mauseri behen'],
  ['eB.W', 'भाभी', 'Bhabhi'],
  ['eZ.H', 'जीजा', 'Jija'],
  ['B.S', 'भतीजा', 'Bhatija'],
  ['B.D', 'भतीजी', 'Bhatiji'],
  ['Z.S', 'भांजा', 'Bhanja'],
  ['Z.D', 'भांजी', 'Bhanji'],
  ['S.S', 'पोता', 'Pota'],
  ['S.D', 'पोती', 'Poti'],
  ['D.S', 'नाती', 'Naati'],
  ['D.D', 'नातिन', 'Naatin'],
  ['S.W', 'बहू', 'Bahu'],
  ['D.H', 'दामाद', 'Damaad'],
  ['{sp}.F', 'ससुर', 'Sasur'],
  ['{sp}.M', 'सास', 'Saas'],
  ['W.B', 'साला', 'Saala'],
  ['W.Z', 'साली', 'Saali'],
  ['W.Z.H', 'साढ़ू', 'Saadhu'],
  ['H.eB', 'जेठ', 'Jeth'],
  ['H.yB', 'देवर', 'Devar'],
  ['H.Z', 'ननद', 'Nanad'],
  ['H.eB.W', 'जेठानी', 'Jethani'],
  ['H.yB.W', 'देवरानी', 'Devrani'],
])

export const TERMS: Record<Language, TermTable> = { en, ta, te, hi }
