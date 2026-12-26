/** Finds text that looks like a citation typed by hand, such as "(Smith, 2020)" or "王小明等（2020）". Prefers to miss one over a false alarm. */

/** Before this year, a name in brackets can also be the person who named a species. */
const OLD = 1950;
/** Words that stand before a year and are not authors. Months and seasons, parts of a text, places, publishers and programs. */
const NOT_AUTHORS = new Set(
	(
		'january february march april may june july august september october november december jan feb mar apr jun jul aug sep sept oct nov dec ' +
		'monday tuesday wednesday thursday friday saturday sunday spring summer autumn fall winter easter christmas since until before after during from around early late mid ' +
		'figure fig table chapter section appendix version edition volume vol issue part no number note source year model phase wave round study act law regulation directive article page equation ' +
		'born founded established published updated revised accessed retrieved released reprinted original total baseline season series census survey report conference congress summit olympics cup expo ' +
		'europe asia africa america oceania england scotland wales london paris berlin madrid rome vienna geneva zurich basel bern brussels amsterdam rotterdam copenhagen stockholm oslo helsinki dublin edinburgh glasgow ' +
		'manchester oxford cambridge lisbon barcelona milan munich hamburg frankfurt heidelberg cologne prague warsaw budapest athens istanbul ankara moscow kyiv cairo nairobi lagos johannesburg dubai doha tehran ' +
		'delhi mumbai bangalore dhaka karachi bangkok jakarta manila hanoi beijing shanghai guangzhou shenzhen wuhan nanjing tianjin chongqing chengdu hangzhou xian taipei seoul busan tokyo kyoto osaka sydney melbourne ' +
		'brisbane perth auckland wellington toronto montreal vancouver ottawa boston chicago houston dallas denver seattle philadelphia atlanta miami washington baltimore detroit portland york ' +
		'california texas florida ohio michigan illinois virginia arizona oregon hawaii alaska ontario quebec bogota lima santiago havana rio kyoto paris copenhagen glasgow sendai ' +
		'springer elsevier wiley routledge sage pearson python stata excel windows android office matlab prisma helsinki'
	).split(' '),
);
/** Words with a Chinese family name in front that are not names. Places, and parts of a text. */
const NOT_CHINESE_NAMES =
	/[年月日季省市县区州国版本稿图表章节页期号员院校部局]$|^(武汉|江苏|江西|江南|云南|安徽|黄山|黄河|金华|金融|石家庄|连云港|包头|曲阜|沈阳|成都|成果|成员|成立|成人|康定|方法|方案|方面|高中|高等|高考|高新|高级|安全|安装|白天|白色|常见|常规|常用|程序|程度|华东|华南|华北|华中|马德里|秦皇岛|张家口|张家界|张掖|余姚|万元|万人|万历|关于|关系|路线|路径|向量|向导|汤加|于是|施工|施行|许可|许多|徐汇|任务|任何|任意|钟表|孔子|孟子|顾客|史料|史记|陆地|陆军|齐鲁|谢谢|和平|严重|严格|温度|温室|毛泽东思想|党员|党史|党章|唐代|宋代|元代|明代|周年|周边|周期|周围)/;

const SURNAMES = '王李张刘陈杨黄赵吴周徐孙马朱胡郭何高林罗郑梁谢宋唐许韩冯邓曹彭曾肖田董袁潘于蒋蔡余杜叶程苏魏吕丁任沈姚卢姜崔钟谭陆汪范金石廖贾夏韦付方白邹孟熊秦邱江尹薛闫段雷侯龙史陶黎贺顾毛郝龚邵万钱严覃武戴莫孔向汤温康施文牛樊葛邢安齐易乔伍庞颜倪庄聂章鲁岳翟殷詹申欧耿关兰焦俞左柳甘祝包宁尚符舒阮柯纪梅童凌毕单季裴霍涂成苗谷盛曲翁冉骆蓝路游辛靳管柴蒙鲍华喻祁蒲房滕屈饶解牟艾尤阳时穆农司卓古吉缪简车项连芦麦褚娄窦戚岑景党宫费卜冷晏席卫米柏宗瞿桂全佟应臧闵苟邬边卞姬师和仇栾隋商刁沙荣巫寇桑郎甄丛仲虞敖巩明佘池查麻苑迟邝';
const HAN_NAME = `(?:欧阳|司马|上官|诸葛|东方|皇甫|尉迟|公孙|慕容|令狐)\\p{Script=Han}{1,2}|[${SURNAMES}]\\p{Script=Han}{1,2}`;
const LETTER = "[\\p{L}\\p{M}'’-]";
const NAME = `(?:\\p{Lu}\\.[ -]?)*(?:(?:[Vv]an|[Vv]on|[Dd]e|der|den|[Dd]el|[Dd]ella|[Dd]i|[Dd]a|[Dd]os|[Dd]u|la|le|el|al|bin|ibn|ter|ten)[ -])*\\p{Lu}${LETTER}*\\p{Ll}${LETTER}*`;
const YEAR = '(?:(?:1[5-9]|20)\\d\\d(?!\\d)[a-z]?|n\\.d\\.)';
const PAGES = '(?:[,，:：]? ?(?:(?:pp?|paras?|ch|chap)\\. ?|第 ?)?\\d+(?: ?[-–—] ?\\d+)?(?: ?页)?)?';
const YEARS = `${YEAR}年?(?:[,，、] ?(?:${YEAR}|[a-z]\\b))*`;

const IN_BRACKETS = /[(（]([^()（）]{5,300})[)）]/gu;
const BEFORE_CITATION = /^(?:see also|see|cf\.?|e\.g\.,?|参见|参考|详见|见|如) ?/iu;
const LATIN = new RegExp(`^(${NAME})((?:, ${NAME})*,? (?:&|and) ${NAME})?(,? et al\\.?| ?等人?)?([,，])? ?${YEARS}(${PAGES})$`, 'u');
const CHINESE = new RegExp(`^(${HAN_NAME})((?:(?:、|和|与|及|，|, ?)(?:${HAN_NAME}))*)( ?等人?)?[,，\\s] ?${YEARS}${PAGES}$`, 'u');
const LATIN_IN_TEXT = new RegExp(`(?<!${LETTER})(${NAME}) et al\\.?,? ?[(（]${YEARS}${PAGES}[)）]`, 'gu');
const CHINESE_IN_TEXT = new RegExp(`((?:${HAN_NAME})) ?等人?[(（]${YEARS}${PAGES}[)）]`, 'gu');
const ANY_IN_TEXT = new RegExp(`(${LETTER}+)(?:['’]s)? ?[(（]${YEARS}${PAGES}[)）]`, 'gu');

let regions: Set<string> | null = null;

/** Names of countries, in English and Chinese. */
function isCountry(name: string): boolean {
	if (!regions) {
		regions = new Set();
		const letters = Array.from('ABCDEFGHIJKLMNOPQRSTUVWXYZ');
		for (const language of ['en', 'zh-CN']) {
			const names = new Intl.DisplayNames(language, { type: 'region', fallback: 'none' });
			for (const a of letters) for (const b of letters) regions.add(names.of(a + b)?.toLowerCase() ?? '-');
		}
	}
	return regions.has(name);
}

const isAuthor = (name: string): boolean => !NOT_AUTHORS.has(name.toLowerCase()) && !isCountry(name.toLowerCase());
const isChineseAuthor = (name: string): boolean => !NOT_CHINESE_NAMES.test(name) && !isCountry(name);

/** "known" has the first authors of the cited sources. With such a name, less proof is needed. */
function isCitation(text: string, known: Set<string>): boolean {
	const inner = text.trim().replace(BEFORE_CITATION, '');
	const latin = LATIN.exec(inner);
	if (latin) {
		const [, name = '', others, etAl, comma] = latin;
		if (known.has(name)) return true;
		// Names of animals and plants have such brackets too, as in "Vulpes lagopus (Linnaeus, 1758)".
		if (!etAl && Number(/\d{4}/.exec(inner)?.[0] ?? OLD) < OLD) return false;
		if (![name, ...(others?.match(/\p{Lu}[^\s,]*/gu) ?? [])].every(isAuthor)) return false;
		return !!others || !!etAl || !!comma;
	}
	const chinese = CHINESE.exec(inner);
	if (chinese) return [chinese[1] ?? '', ...(chinese[2] ?? '').split(/[、和与及，,]/)].every((name) => !name.trim() || isChineseAuthor(name.trim()));
	// Names of organizations have no fixed form, so only those of cited sources count.
	const end = new RegExp(`[,，]? ?${YEARS}${PAGES}$`, 'u').exec(inner);
	return !!end && known.has(inner.slice(0, end.index).trim());
}

export interface Typed {
	at: number;
	length: number;
}

/** "text" has U+FFFC in the place of fields. */
export function typedCitations(text: string, known: Set<string>): Typed[] {
	const found: Typed[] = [];
	const add = (match: RegExpExecArray): unknown => found.push({ at: match.index, length: match[0].length });
	for (const match of text.matchAll(IN_BRACKETS)) if (match[1]?.split(/[;；]/).some((part) => isCitation(part, known))) add(match);
	for (const match of text.matchAll(LATIN_IN_TEXT)) if (isAuthor(match[1] ?? '')) add(match);
	for (const match of text.matchAll(CHINESE_IN_TEXT)) if (match[1]?.length === 3 && isChineseAuthor(match[1])) add(match);
	for (const match of text.matchAll(ANY_IN_TEXT)) {
		const word = match[1] ?? '';
		// Chinese has no spaces, so the name is the end of what stands before the bracket.
		if (known.has(word) || (/\p{Script=Han}$/u.test(word) && [2, 3, 4].some((length) => known.has(word.slice(-length))))) add(match);
	}
	return found.sort((a, b) => a.at - b.at);
}
