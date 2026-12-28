// Headlines state events directly ("Two killed in firing"), without the
// "reported" wording the passage rules need. These rules pick headlines to read
// first. They do not judge whether a report is true or predict an event.
export const HEADLINE_RULES_VERSION='india-headlines-2';
export const HEADLINE_RULES=Object.freeze([
  {code:'warning',label:'Threat or attack',pattern:'\\battacked\\b|(?<!heart |personal |scathing |verbal )\\battack(?:s)? (?:on|in|at|kills?|leaves?|near)\\b|\\bambush(?:ed)?\\b|\\bair ?strikes?\\b|\\bmissiles?\\b|\\bshelling\\b|\\binfiltrat\\w+|\\bmilitants?\\b|\\bterrorists?\\b|\\bterror (?:attack|plot|module|alert|threat)s?\\b|\\b(?:bomb|death|security) threats?\\b|\\bthreat (?:call|e-?mail|letter)s?\\b|\\b(?:tankers?|ships?|vessels?) (?:hit|struck|seized)\\b|\\bhijack\\w*|\\bhostages?\\b|\\bhigh alert\\b|\\bon alert\\b'},
  {code:'violence',label:'Armed or mob violence',pattern:'\\bfiring (?:at|in|on|near|outside|inside)\\b|\\bopen(?:s|ed)? fire\\b|\\bgunfire\\b|\\bgunned down\\b|\\bshot (?:dead|at|in)\\b|\\bshoot-?out\\b|\\bgun(?:battle|fight)\\b|\\bencounter\\b|\\bclash(?:es|ed)? (?:in|at|with|between|near|erupt|break|leave|kill)\\w*\\b|\\briot(?:s|ing)?\\b|\\bmob (?:attack|lynch|kill|torch|storm)\\w*|\\blynch\\w*|\\barson\\b|\\bstone[- ]pelting\\b|\\bviolence (?:in|at|erupts|breaks|grips)\\b|\\bcommunal (?:tension|violence)\\b'},
  {code:'explosive',label:'Explosion or explosive',pattern:'\\bexplosions?\\b|\\bblasts?\\b(?! from| past)|\\bIED\\b|\\bgrenades?\\b|\\bexplosives\\b|\\bbombs?\\b(?! threat)|\\bbombing\\b'},
  {code:'aerial',label:'Drone or airspace',pattern:'\\bdrones? (?:spotted|sighted|seen|attack|shot|downed|recovered|intercepted|strike)\\w*|\\bairspace (?:closed|closure|violation|shut)\\b'},
  {code:'unrest',label:'Unrest or disruption',pattern:'\\bprotest(?:s|ers)?\\b|\\bon strike\\b|\\bstrike to\\b|\\b(?:indefinite|general|nationwide|state-?wide) strike\\b|\\bbandh\\b|\\bcurfew\\b|\\bblockades?\\b|\\bprohibitory orders\\b|\\binternet (?:suspended|shutdown|snapped)\\b|\\bstorm(?:ed|ing) (?:of|the|into)?\\b|\\bbraces? for\\b|\\bamid .{0,30}\\bunrest\\b|\\bwarns? of .{0,30}\\b(?:agitation|protests?|stir)\\b'},
  {code:'security',label:'Border or security alert',pattern:'\\bsecurity\\b.{0,20}\\bborder\\b|\\bborder\\b.{0,20}\\b(?:tension|tense|sealed|closed|skirmish)\\b'},
  {code:'hazard',label:'Disaster or serious accident',pattern:'\\b(?:\\d+|one|two|three|four|five|six|seven|eight|nine|ten|several|many|dozens|scores) (?:\\w+ ){0,3}?(?:dead|killed|feared dead|die|died|injured|missing|trapped|stranded|crushed)\\b|\\bavalanches?\\b|\\blandslides?\\b|\\bfloods?\\b|\\bflooding\\b|\\bcyclones?\\b|\\bearthquakes?\\b|\\bcloudburst\\b|\\btsunami\\b|\\bstampede\\b|\\bderail\\w*|\\b(?:building|bridge|roof|wall|mine|tunnel|flyover|house|scaffolding)\\b.{0,25}\\bcollaps\\w+|\\bcollapse (?:kills|traps|leaves)\\b|\\bsnow(?:fall|storm|bound|ed in)\\b|\\bsnow buries\\b|\\bdisrupts?\\b.{0,20}\\b(?:traffic|flights|trains|power|supply)\\b|\\bcapsiz\\w+|\\bblaze\\b|\\bgutted\\b|\\bfire (?:breaks|broke|guts|kills|at|in|erupts)\\b|\\bcrash(?:es|ed)?\\b|\\bcrushed\\b|\\bgas leak\\b|\\bstranded\\b|\\bevacuat\\w+|\\bflights?\\b.{0,50}\\bcancelled\\b|\\btrains?\\b.{0,20}\\b(?:cancelled|delayed)\\b|\\boutbreak\\b|\\bred alert\\b'},
  {code:'cyber',label:'Cyber incident',pattern:'\\bcyber-?attack(?:s|ed)?\\b|\\bransomware\\b|\\bdata (?:breach|leak)\\b|\\bhacked\\b|\\bhackers?\\b'},
]);
// The event is over, or the headline is about its handling, politics or memory.
const FOLLOW_UP=/\b(?:accused|bail|sentenced|convicted|jailed|gets \d+ years|charge-?sheet|anniversary|compensation|ex[- ]gratia|tribute|remember(?:s|ing)?|assures?|spared|norms|tragedy|initial probe|mourns?|autopsy|those responsible|DNA samples|explained|what (?:we know|happened|did)|faces behind|special session|courage|lauds?|hails?|bars?|barred|ban on|panel|raises? .{0,40}in parliament|sabha|awards?|film|movie|book)\b|\bhighlights\b|\b(?:19|20)\d\d (?:attack|blast|riot)/iu;
const FIGURATIVE=/\b(?:heart attack|under fire|cease-?fire|fire safety|crash diet|market crash|stocks? crash|prices? crash|poll encounter|photo ?bomb|blast from the past)\b/iu;

export function headlineSignals(text){
  if(typeof text!=='string'||text.length>4000)throw Error('Headline rules need a bounded headline.');
  if(FIGURATIVE.test(text))return {signals:[],truncated:false};
  const followUp=text.match(FOLLOW_UP)?.[0]??'';
  const signals=HEADLINE_RULES.flatMap(rule=>{
    const m=new RegExp(rule.pattern,'iu').exec(text);
    return m?[{code:rule.code,label:rule.label,quote:m[0],start:m.index,end:m.index+m[0].length,clause:{quote:text,start:0,end:text.length},
      polarity:followUp?'Context only':'Reported claim',
      polarityReason:followUp?`Follow-up wording: “${followUp}”.`:'The headline states an event. It is not independently confirmed.'}]:[];
  });
  return {signals,truncated:false};
}
export const needsEarlyReview=text=>headlineSignals(text).signals.some(signal=>signal.polarity==='Reported claim');

export const HEADLINE_EVALUATION='Checked on 28 December 2026: an earlier version of these rules found 9 of 17 headlines that needed review among 93 it had not seen, and 4 of its 13 alerts were false. One reviewer labelled them.';
