const stems = [..."甲乙丙丁戊己庚辛壬癸"];
const branches = [..."子丑寅卯辰巳午未申酉戌亥"];
const zodiac = ["牡羊座", "牡牛座", "双子座", "蟹座", "獅子座", "乙女座", "天秤座", "蠍座", "射手座", "山羊座", "水瓶座", "魚座"];
const easternElements = ["木", "火", "土", "金", "水"];
const westernElements = ["火", "地", "風", "水"];
const easternThemes = ["時間をかけて育てる", "熱意を形にする", "日々の土台を整える", "優先順位を絞る", "状況を見ながら柔軟に進む"];
const westernThemes = ["まず試してみる", "手触りのある習慣を作る", "話しながら視点を増やす", "自分と相手の気持ちを確かめる"];
const DAY = 86_400_000;
const mod = (number, by) => ((number % by) + by) % by;
const angle = value => value * Math.PI / 180;
const pillar = (stem, branch = stem) => stems[mod(stem, 10)] + branches[mod(branch, 12)];

function longitude(millisecondsUTC) {
  const elapsed = millisecondsUTC / DAY + 2440587.5 - 2451545.0;
  const anomaly = angle(mod(357.529 + 0.98560028 * elapsed, 360));
  return mod(280.459 + 0.98564736 * elapsed + 1.915 * Math.sin(anomaly) + 0.020 * Math.sin(2 * anomaly), 360);
}

export function calendarReading(date, time = "") {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || (time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(time))) return null;
  const day = Date.parse(`${date}T00:00:00Z`);
  if (!Number.isFinite(day) || new Date(day).toISOString().slice(0, 10) !== date) return null;
  const year = Number(date.slice(0, 4));
  if (year < 1900 || year > 2100) return null;
  const month = Number(date.slice(5, 7));
  const midnightJST = day - 9 * 3_600_000;
  const [hour, minute] = (time || "12:00").split(":").map(Number);
  const timeUTC = midnightJST + (hour * 60 + minute) * 60_000;
  const solar = longitude(timeUTC);
  // Use a conservative boundary margin for the approximate solar ephemeris.
  const beginning = longitude(time ? timeUTC - 2_700_000 : midnightJST - 2_700_000);
  const end = longitude(time ? timeUTC + 2_700_000 : midnightJST + DAY + 2_700_000);
  const monthIndex = value => Math.floor(mod(value - 315, 360) / 30);
  const zodiacIndex = value => Math.floor(value / 30);
  const monthUncertain = monthIndex(beginning) !== monthIndex(end);
  const yearUncertain = monthUncertain && monthIndex(beginning) === 11 && monthIndex(end) === 0;
  const zodiacUncertain = zodiacIndex(beginning) !== zodiacIndex(end);
  const yearIndex = year - 4 - Number(month <= 2 && solar >= 270 && solar < 315);
  const lunarMonth = monthIndex(solar);
  const dayIndex = Math.floor(day / DAY) + 2440588 + 49;
  const dayStem = mod(dayIndex, 10);
  const hourBranch = Math.floor((hour + 1) / 2) % 12;
  const east = Math.floor(dayStem / 2);
  const west = zodiacIndex(solar) % 4;
  return {
    time_standard: "JST",
    pillars: {
      year: yearUncertain ? null : pillar(yearIndex),
      month: monthUncertain ? null : pillar(2 * mod(yearIndex, 5) + 2 + lunarMonth, lunarMonth + 2),
      day: pillar(dayIndex),
      hour: time ? pillar(2 * (dayStem % 5) + hourBranch, hourBranch) : null,
    },
    sun_sign: zodiacUncertain ? null : zodiac[zodiacIndex(solar)],
    day_element: easternElements[east],
    sun_element: zodiacUncertain ? null : westernElements[west],
    eastern_theme: easternThemes[east],
    western_theme: zodiacUncertain ? null : westernThemes[west],
    boundary_uncertain: monthUncertain || zodiacUncertain,
  };
}
