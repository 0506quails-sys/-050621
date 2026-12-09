interface Quote {
  id: string
  text: string
  author: string
  original: string
  sourceUrl: string
  source: string
  translation: 'direct' | 'paraphrase'
}

const analectsUrl = 'https://github.com/chinese-poetry/chinese-poetry/blob/master/%E8%AE%BA%E8%AF%AD/lunyu.json'
const editions = {
  confucius: ['공자', '논어', analectsUrl],
  zengzi: ['증자', '논어', analectsUrl],
  zixia: ['자하', '논어', analectsUrl],
  bacon: ['프랜시스 베이컨', 'The Essays or Counsels, Civil and Moral', 'https://www.gutenberg.org/ebooks/575'],
  franklin: ['벤저민 프랭클린', 'Autobiography of Benjamin Franklin', 'https://www.gutenberg.org/ebooks/20203'],
  emerson: ['랠프 월도 에머슨', 'Essays: First Series', 'https://www.gutenberg.org/ebooks/2944'],
  thoreau: ['헨리 데이비드 소로', 'Walden', 'https://www.gutenberg.org/ebooks/205'],
  smiles: ['새뮤얼 스마일스', 'Self Help; with Illustrations of Conduct and Perseverance', 'https://www.gutenberg.org/ebooks/935'],
  douglass: ['프레더릭 더글러스', 'Narrative of the Life of Frederick Douglass, an American Slave', 'https://www.gutenberg.org/ebooks/23'],
  wollstonecraft: ['메리 울스턴크래프트', 'A Vindication of the Rights of Woman', 'https://www.gutenberg.org/ebooks/3420'],
  starrett: ['헬렌 에킨 스타렛', 'Letters to a Daughter', 'https://www.gutenberg.org/ebooks/15419'],
} as const

function quote(id: string, edition: keyof typeof editions, section: string, text: string, original: string,
  translation: Quote['translation'] = 'direct'): Quote {
  const [author, work, sourceUrl] = editions[edition]
  return { id, text, author, original, sourceUrl, source: `${work} · ${section}`, translation }
}

// The sequence is part of daily selection. Preserve existing IDs and order when editing entries.
export const DAILY_QUOTES: readonly Quote[] = [
  quote('practice-what-you-learn', 'confucius', '학이 1.1', '배우고 때때로 익히니, 또한 기쁘지 않은가?', '学而时习之，不亦说乎？'),
  quote('studies-and-ability', 'bacon', 'Of Studies', '배움은 즐거움을 주고, 말을 풍부하게 하며, 일을 하는 힘을 길러 준다.', 'STUDIES serve for delight, for ornament, and for ability.', 'paraphrase'),
  quote('trust-yourself', 'emerson', 'Self-Reliance', '스스로를 믿어라.', 'Trust thyself'),
  quote('a-time-for-each-task', 'franklin', 'Part Two · Order', '모든 물건에 자리를 정하고, 모든 일에 시간을 정하라.', 'Let all your things have their places; let each part of your business have its time.'),
  quote('read-deliberately', 'thoreau', 'Reading', '책은 쓰인 만큼 신중하고 차분하게 읽어야 한다.', 'Books must be read as deliberately and reservedly as they were written.'),
  quote('learn-a-difficulty', 'smiles', 'Chapter XI · Self-Culture—Facilities and Difficulties', '배움은 어려움 하나를 극복하는 일이다. 하나를 넘어서면 다른 어려움도 넘는 데 도움이 된다.', 'Everything that we learn is the mastery of a difficulty; and the mastery of one helps to the mastery of others.'),
  quote('review-and-discover', 'confucius', '위정 2.11', '옛것을 익혀 새것을 알면 스승이 될 수 있다.', '温故而知新，可以为师矣。'),
  quote('strengthen-the-mind', 'wollstonecraft', 'Chapter 2', '여성의 생각을 넓혀 그 마음에 힘을 길러 주면, 맹목적인 복종도 끝날 것이다.', 'Strengthen the female mind by enlarging it, and there will be an end to blind obedience'),
  quote('patient-work', 'starrett', 'Letter III · Aims in Life', '어떤 일이든 잘 해내려면 인내와 끈기, 결심이 필요하다.', 'it takes patience, perseverance, and determination, to do any kind of work well.'),
  quote('weigh-and-consider', 'bacon', 'Of Studies', '반박하거나 곧이곧대로 믿거나 말거리를 찾으려 읽기보다, 깊이 생각하고 판단하려 읽어라.', 'Read not to contradict and confute; nor to believe and take for granted; nor to find talk and discourse; but to weigh and consider.', 'paraphrase'),
  quote('path-to-freedom', 'douglass', 'Chapter VI', '그 순간 나는 노예 상태에서 자유로 가는 길을 깨달았다.', 'From that moment, I understood the pathway from slavery to freedom.'),
  quote('learn-and-think', 'confucius', '위정 2.15', '배우기만 하고 생각하지 않으면 막막하고, 생각만 하고 배우지 않으면 위태롭다.', '学而不思则罔，思而不学则殆。'),
  quote('resolve-and-do', 'franklin', 'Part Two · Resolution', '해야 할 일을 하기로 결심하고, 결심한 일은 꼭 해내라.', 'Resolve to perform what you ought; perform without fail what you resolve.'),
  quote('wholehearted-work', 'emerson', 'Self-Reliance', '일에 마음을 쏟고 최선을 다한 사람은 홀가분하고 기쁘다.', 'A man is relieved and gay when he has put his heart into his work and done his best'),
  quote('a-new-era', 'thoreau', 'Reading', '책 한 권을 읽고 인생의 새 시기를 맞은 사람이 얼마나 많은가.', 'How many a man has dated a new era in his life from the reading of a book.'),
  quote('best-instructors', 'smiles', 'Chapter XI · Self-Culture—Facilities and Difficulties', '어려움은 좋은 스승이고, 실수는 흔히 가장 값진 경험이 된다.', 'Those difficulties are, however, our best instructors, as our mistakes often form our best experience.'),
  quote('know-what-you-know', 'confucius', '위정 2.17', '아는 것을 안다고 하고 모르는 것을 모른다고 하는 것, 그것이 아는 것이다.', '知之为知之，不知为不知，是知也。'),
  quote('books-to-digest', 'bacon', 'Of Studies', '맛만 볼 책도 있고 삼킬 책도 있으며, 꼭꼭 씹어 소화할 책도 있다.', 'Some books are to be tasted, others to be swallowed, and some few to be chewed and digested'),
  quote('power-of-reason', 'wollstonecraft', 'Chapter 2', '누구나 스스로 이성을 써서 덕을 기를 수 있다.', 'every being may become virtuous by the exercise of its own reason'),
  quote('a-determined-reader', 'douglass', 'Chapter VI', '혼자 배우기 어렵다는 것을 알았지만, 큰 희망과 굳은 결심을 안고 글 읽기를 배우기 시작했다.', 'Though conscious of the difficulty of learning without a teacher, I set out with high hope, and a fixed purpose, at whatever cost of trouble, to learn how to read.', 'paraphrase'),
  quote('face-your-example', 'confucius', '이인 4.17', '어진 사람을 보면 본받을 것을 생각하고, 그렇지 않은 사람을 보면 자신을 돌아보라.', '见贤思齐焉，见不贤而内自省也。'),
  quote('the-good-i-do', 'franklin', 'Part Two · Morning schedule', '오늘 나는 어떤 좋은 일을 할까?', 'What good shall I do this day?'),
  quote('what-i-must-do', 'emerson', 'Self-Reliance', '내가 마음 쓸 일은 내가 해야 할 일이지, 다른 사람의 생각이 아니다.', 'What I must do is all that concerns me, not what the people think.'),
  quote('a-written-word', 'thoreau', 'Reading', '글로 남긴 말은 가장 귀한 유산이다.', 'A written word is the choicest of relics.'),
  quote('much-by-trying', 'smiles', 'Chapter XI · Self-Culture—Facilities and Difficulties', '해 보기만 해도 많은 것을 해낼 수 있다.', 'Much will be done if we do but try.'),
  quote('ask-freely', 'confucius', '공야장 5.15', '배우기를 좋아하고 자신보다 낮은 이에게 묻기를 부끄러워하지 않았다.', '敏而好学，不耻下问', 'paraphrase'),
  quote('read-discuss-write', 'bacon', 'Of Studies', '읽기는 생각을 풍부하게 하고, 대화는 말의 순발력을, 글쓰기는 정확함을 길러 준다.', 'Reading maketh a full man; conference a ready man; and writing an exact man.', 'paraphrase'),
  quote('mind-and-body', 'wollstonecraft', 'Introduction', '여성들이 마음과 몸 모두의 힘을 기르기를 바란다.', 'I wish to persuade women to endeavour to acquire strength, both of mind and body', 'paraphrase'),
  quote('your-own-work', 'starrett', 'Letter III · Aims in Life', '쓸모 있고 자신의 힘을 써 볼 만한 일을 골라라.', 'make a choice to do something useful and worthy of your powers.'),
  quote('enjoy-learning', 'confucius', '옹야 6.20', '아는 사람은 좋아하는 사람만 못하고, 좋아하는 사람은 즐기는 사람만 못하다.', '知之者不如好之者；好之者不如乐之者。'),
  quote('day-in-review', 'franklin', 'Part Two · Evening schedule', '오늘 나는 어떤 좋은 일을 했나?', 'What good have I done to-day?'),
  quote('insist-on-yourself', 'emerson', 'Self-Reliance', '자신의 방식을 지켜라. 남을 흉내 내지 마라.', 'Insist on yourself; never imitate.', 'paraphrase'),
  quote('books-are-wealth', 'thoreau', 'Reading', '책은 세상의 귀한 재산이며 세대와 나라가 물려받을 유산이다.', 'Books are the treasured wealth of the world and the fit inheritance of generations and nations.'),
  quote('the-help-of-many', 'douglass', 'Chapter VII', '때마다 곳곳에서 받은 그들의 친절한 도움으로, 마침내 글을 읽게 되었다.', 'With their kindly aid, obtained at different times and in different places, I finally succeeded in learning to read.'),
  quote('quiet-practice', 'confucius', '술이 7.2', '조용히 익혀 마음에 새기고, 배움에 싫증 내지 않고, 가르치기에 지치지 않는다.', '默而识之，学而不厌，诲人不倦'),
  quote('mathematical-attention', 'bacon', 'Of Studies', '수학의 증명에서는 잠깐만 집중을 놓쳐도 처음부터 다시 해야 한다.', "So if a man's wit be wandering, let him study the mathematics; for in demonstrations, if his wit be called away never so little, he must begin again.", 'paraphrase'),
  quote('one-attempt', 'smiles', 'Chapter XI · Self-Culture—Facilities and Difficulties', '힘을 기울인 한 번의 시도는 천 번의 바람보다 값지다.', 'one energetic attempt is worth a thousand aspirations.'),
  quote('thinking-for-oneself', 'wollstonecraft', 'Chapter 2', '스스로 생각하고 이치를 따지는 법을 배우는 일은 중요하다.', 'the important task of learning to think and reason.', 'paraphrase'),
  quote('learn-from-others', 'confucius', '술이 7.22', '세 사람이 함께 가면 그중에 반드시 내 스승이 있다.', '三人行，必有我师焉。'),
  quote('avoid-trifles', 'franklin', 'Part Two · Tranquillity', '사소한 일이나 피할 수 없는 일에 마음이 흔들리지 않게 하라.', 'Be not disturbed at trifles, or at accidents common or unavoidable.'),
  quote('enthusiasm', 'emerson', 'Circles', '열정 없이 이루어진 큰일은 없다.', 'Nothing great was ever achieved without enthusiasm.'),
  quote('live-deliberately', 'thoreau', 'Where I Lived, and What I Lived For', '나는 삶을 깊이 생각하며 살고 싶어 숲으로 갔다.', 'I went to the woods because I wished to live deliberately', 'paraphrase'),
  quote('writing-with-chalk', 'douglass', 'Chapter VII', '담장과 벽과 길바닥이 내 공책이었고, 분필 한 조각이 내 펜과 잉크였다.', 'my copy-book was the board fence, brick wall, and pavement; my pen and ink was a lump of chalk.'),
  quote('seek-actively', 'confucius', '술이 7.20', '나는 태어나면서부터 안 것이 아니다. 옛것을 좋아하여 부지런히 찾았다.', '我非生而知之者，好古，敏以求之者也。'),
  quote('wise-use-studies', 'bacon', 'Of Studies', '꾀 많은 이는 배움을 업신여기고, 순진한 이는 감탄하며, 지혜로운 이는 배움을 활용한다.', 'Crafty men contemn studies, simple men admire them, and wise men use them'),
  quote('meet-the-obstacle', 'smiles', 'Chapter XI · Self-Culture—Facilities and Difficulties', '장애물은 직접 맞서야 넘어설 수 있다.', 'obstacles are to be overcome by grappling with them'),
  quote('start-the-work', 'starrett', 'Letter II · Self-Control and Self-Culture', '꾸물거리지 않고 바로 일이나 공부를 시작하겠다.', 'I will not loiter, but immediately set about my work or study'),
  quote('learn-from-what-you-hear', 'confucius', '술이 7.28', '많이 듣고 그중 좋은 것을 골라 따르며, 많이 보고 마음에 새겨라.', '多闻，择其善者而从之；多见而识之', 'paraphrase'),
  quote('good-habits', 'franklin', 'Part Two · Habit', '나쁜 습관은 끊고 좋은 습관은 들여 굳혀야 한다.', 'contrary habits must be broken, and good ones acquired and established'),
  quote('be-unique', 'emerson', 'Self-Reliance', '탁월한 사람은 누구나 저마다의 고유함을 지닌다.', 'Every great man is a unique.'),
  quote('we-change', 'thoreau', 'Conclusion', '사물이 변하는 게 아니라 우리가 변한다.', 'Things do not change; we change.'),
  quote('facing-uphill', 'smiles', 'Chapter XI · Self-Culture—Facilities and Difficulties', '성공으로 가는 길은 가파를 수 있으며, 정상에 닿고자 하는 사람의 힘을 시험한다.', 'The road to success may be steep to climb, and it puts to the proof the energies of him who would reach the summit.'),
  quote('prepare-your-tools', 'confucius', '위령공 15.10', '장인이 일을 잘하려면 먼저 도구를 날카롭게 갈아야 한다.', '工欲善其事，必先利其器。'),
  quote('experience-and-study', 'bacon', 'Of Studies', '배움은 타고난 재능을 다듬고, 경험은 배움을 다듬는다.', 'They perfect nature, and are perfected by experience', 'paraphrase'),
  quote('strength-of-attempting', 'emerson', 'Self-Reliance', '자신이 무엇을 할 수 있는지는 해 보기 전까지 스스로도 모른다.', 'none but he knows what that is which he can do, nor does he know until he has tried.', 'paraphrase'),
  quote('daily-reflection', 'zengzi', '학이 1.4', '나는 날마다 세 가지로 자신을 돌아본다.', '吾日三省吾身', 'paraphrase'),
  quote('do-not-rush', 'confucius', '자로 13.17', '서두르면 목적지에 이르지 못한다.', '欲速则不达'),
  quote('strength-through-encounter', 'smiles', 'Chapter XI · Self-Culture—Facilities and Difficulties', '어려움을 마주하면 힘이 길러지고 솜씨가 다듬어진다.', 'Encounter with it will train his strength, and discipline his skill', 'paraphrase'),
  quote('steadfast-questioning', 'zixia', '자장 19.6', '널리 배우되 뜻을 굳게 하고, 간절히 묻고 가까운 일부터 깊이 생각하라.', '博学而笃志，切问而近思', 'paraphrase'),
  quote('correct-your-mistakes', 'confucius', '위령공 15.30', '잘못하고도 고치지 않는 것, 그것이 잘못이다.', '过而不改，是谓过矣。'),
]

const millisecondsPerDay = 86_400_000
const firstDay = Date.UTC(2026, 0, 1) / millisecondsPerDay

export function selectDailyQuote(seoulDate: string) {
  // Date-only ISO keys represent consecutive calendar days, independent of the browser time zone.
  const days = Date.parse(`${seoulDate}T00:00:00Z`) / millisecondsPerDay - firstDay
  const index = ((days % DAILY_QUOTES.length) + DAILY_QUOTES.length) % DAILY_QUOTES.length
  return DAILY_QUOTES[index]
}
