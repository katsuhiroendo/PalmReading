export const lineNames = { life_line: "生命線", head_line: "頭脳線", heart_line: "感情線" };
export const secondaryLineNames = { fate_line: "運命線", sun_line: "太陽線", mercury_line: "水星線" };
export const handNames = { RIGHT: "右手", LEFT: "左手" };

export function compareHands(right, left) {
  return Object.entries({ ...lineNames, ...secondaryLineNames }).map(([key, title]) => {
    const rightLine = right.features[key];
    const leftLine = left.features[key];
    const length = line => line?.status === "DETECTED" ? line.length_norm : null;
    const rightLength = length(rightLine);
    const leftLength = length(leftLine);
    return { key, title, right: rightLength, left: leftLength,
      difference: rightLength == null || leftLength == null ? null : Number((rightLength - leftLength).toFixed(3)) };
  });
}

const matches = {
  ">": (value, threshold) => typeof value === "number" && value > threshold,
  "<=": (value, threshold) => typeof value === "number" && value <= threshold,
  "=": (value, expected) => value === expected,
};

export function lineReading(rules, feature) {
  return (rules ?? []).filter(rule => matches[rule.op](feature[rule.field], rule.value))
    .map(rule => rule.text).join("");
}

export function overallReading(knowledge, features) {
  const names = { ...lineNames, ...secondaryLineNames };
  const evidence = Object.entries(names).filter(([key]) => features[key]?.status === "DETECTED")
    .map(([line, label]) => ({ line, label }));
  const observations = evidence.flatMap(item => {
    const interpretation = lineReading(knowledge.rules[item.line], features[item.line]);
    return interpretation ? [{ ...item, interpretation }] : [];
  });
  const combination = knowledge.overall.find(rule =>
    rule.lines.every(line => features[line]?.status === "DETECTED"));
  const single = observations[0];
  if (!combination && !single) return { status: "UNRESOLVED", evidence: [], interpretation: null };
  const cited = evidence.filter(item => combination?.lines.includes(item.line) ||
    observations.some(observation => observation.line === item.line));
  return {
    status: "INTERPRETED",
    evidence: cited,
    interpretation: combination?.text ?? single.interpretation,
    observations: combination ? observations : observations.slice(1),
    outlook: combination?.outlook ?? "これからの流れを読むときは、ここで見えた特徴を、実際の暮らしや人との関わりに重ねてみます。小さく試したときの手応えから、次に深めたいことを選びやすくなりますよ。",
    recommendation: combination?.recommendation ?? "鑑定の中でしっくりきた読み方を一つ選び、今週の予定に取り入れられる小さな行動にしてみてください。試したあとに無理なく続けられたか振り返ると、自分に合った形が見つけやすくなります。",
  };
}

export function topicReadings(topics, features) {
  return topics.map(({ id, title, rules, outlook, recommendation, limitation }) => {
    const rule = rules.find(({ line, field, op, value }) =>
      features[line]?.status === "DETECTED" && matches[op](features[line][field], value));
    return {
      id, title,
      status: rule ? "INTERPRETED" : "UNRESOLVED",
      evidence: rule ? { line: rule.line, field: rule.field, value: features[rule.line][rule.field], label: rule.observation } : null,
      interpretation: rule?.reading ?? null,
      outlook: rule ? (rule.outlook ?? outlook) : null,
      recommendation: rule ? (rule.recommendation ?? recommendation) : null,
      ...(limitation && { limitation }),
    };
  });
}
