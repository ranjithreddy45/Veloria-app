// ============================================================
// Sales coach: a private practice room (owner's design, 30 Dec 2026).
// ------------------------------------------------------------
// Six made-up customer conversations. The salesperson types a reply and it is
// checked against five skills by looking for words and phrases: a guided
// practice, NOT an AI and not a judge of a real call. It reads English only.
// Nothing is saved, sent or scored anywhere else, and it earns no Velos.
// Pure, so the checks can be tested.
// ============================================================

export interface CoachTurn {
  /** What the customer says. */
  customer: string;
  /** A reply that shows all five skills ("Try an example"). */
  example: string;
}

export interface CoachScenario {
  key: string;
  title: string;
  aim: string;
  /** The made-up enquiry behind the conversation. */
  context: string;
  /** What to check before replying. */
  tip: string;
  turns: [CoachTurn, CoachTurn];
}

export const COACH_SCENARIOS: CoachScenario[] = [
  {
    key: "price",
    title: "Price objection",
    aim: "Protect the margin",
    context: "Reception · 250 guests · ₹2.9 L quotation",
    tip: "Compare guest count, décor, taxes and menu side by side before discussing any change.",
    turns: [
      {
        customer: "Another venue is ₹50,000 cheaper. Can you match their price?",
        example: "I understand, ₹50,000 is a real difference and it is fair to ask. May I see what their quotation includes, so we compare guest count, décor, menu and taxes side by side? I will call you tomorrow at 11 am with the comparison.",
      },
      {
        customer: "Their quote has everything yours has. Just give me your lowest figure.",
        example: "Thank you for being direct. I can't change the price myself, and I don't want to say something I can't keep. Which matters most to you: the menu, the décor or the hall? I will share two package options by 6 pm today so you can pick what fits the budget.",
      },
    ],
  },
  {
    key: "date",
    title: "Date availability",
    aim: "Set expectations",
    context: "Wedding · 600 guests · a February evening",
    tip: "A date is held only once the advance is paid. Say what you can check, not what you hope.",
    turns: [
      {
        customer: "We want 14 February evening. Please block it for us now, we will pay next week.",
        example: "Thank you, I understand you want to be sure of 14 February. I can't hold a date without an advance, so let me check the calendar first. Is the evening slot fixed, or could the morning work too? I will call you at 5 pm today with what is open and the payment link.",
      },
      {
        customer: "The other hall said they will keep the date for us without any payment.",
        example: "I appreciate you telling me, and I see why that feels easier. Here a date is safe only once the advance is in, so that no other family can take it. What would you need to see before paying: the menu, the hall or the final amount? I can meet you on Saturday at 11 am to settle it.",
      },
    ],
  },
  {
    key: "walkthrough",
    title: "Venue walkthrough",
    aim: "Check the layout",
    context: "Engagement · 150 guests · first visit",
    tip: "Know the hall's seated and floating capacity before you answer. Offer to show the layout in person.",
    turns: [
      {
        customer: "The hall looks small in the photos. Will 150 people really fit with a stage and a buffet?",
        example: "That is a fair worry, photos rarely show the real size. Will all 150 be seated for dinner, or is it a floating crowd? Come for a walkthrough on Saturday at 11 am and I will show you the stage and buffet layout for your guest count.",
      },
      {
        customer: "We can only come on a weekday evening, and my parents will decide.",
        example: "Of course, I understand your parents need to see it. Which weekday suits them, and is there anything they are particular about, like parking or the dining area? I can meet you on Wednesday at 6 pm and walk you through the hall.",
      },
    ],
  },
  {
    key: "advance",
    title: "Close the advance",
    aim: "Ask for commitment",
    context: "Wedding reception · quotation agreed at ₹4.2 L",
    tip: "The date is open to others until the advance is in. Say so plainly, without pressure.",
    turns: [
      {
        customer: "Everything is fine. We will pay the advance after the function at home is over, maybe in two weeks.",
        example: "Thank you, I'm glad the quotation works for you, and I understand the function at home comes first. What is holding it for two weeks: the amount, or someone who still needs to agree? I should tell you the date stays open to others until the advance is in. I will call you tomorrow at 10 am.",
      },
      {
        customer: "Can you keep the date for us till then? We are sure about you.",
        example: "I appreciate that, and I would like the date to be yours. I can't hold a date without the advance, and I don't want another family to take it. Who else needs to agree before you pay? I will send the payment link today and call you on Friday at 11 am.",
      },
    ],
  },
  {
    key: "quiet",
    title: "Quiet quotation",
    aim: "Reconnect respectfully",
    context: "Birthday · 80 guests · quotation sent 8 days ago",
    tip: "Ask what is holding the decision. Do not open with a lower price.",
    turns: [
      {
        customer: "Sorry, we got busy. We are still thinking about it.",
        example: "Thank you for taking the call, I understand it has been a busy week. What is still open for you: the date, the menu or the budget? I will call you on Thursday at 4 pm, once you have spoken at home.",
      },
      {
        customer: "Honestly, the budget is a bit high for a birthday.",
        example: "Thank you for telling me, that helps. How many guests are you expecting now, and which parts matter most to you? I will send a version sized to your guest count by tomorrow evening, and we can go through it on a call.",
      },
    ],
  },
  {
    key: "package",
    title: "Package negotiation",
    aim: "Offer a trade-off",
    context: "Sangeet · 300 guests · premium package",
    tip: "Trade, do not give: change the package or the guest count, not the price.",
    turns: [
      {
        customer: "Can you add the DJ and extra lighting for free? The other venue is including it.",
        example: "I understand, the DJ and lighting matter for a sangeet. I can't add them at no charge myself. Would you prefer to swap something in the package for them, or keep everything and add them at cost? I will share both options by 5 pm today.",
      },
      {
        customer: "If you can't do that, at least reduce the price by 10%.",
        example: "Thank you for being clear about the budget. A price change needs my manager's approval, so I won't say yes or no on my own. What total are you trying to stay within? I will speak to my manager and call you tomorrow at noon.",
      },
    ],
  },
];

export type CoachSkillKey = "acknowledge" | "discover" | "margin" | "promise" | "next";

export interface CoachSkill {
  key: CoachSkillKey;
  label: string;
  ok: boolean;
  /** Why it passed, or what to try. */
  note: string;
}

export interface CoachFeedback {
  /** Too short to review: nothing is scored. */
  tooShort: boolean;
  score: number;
  skills: CoachSkill[];
}

export const COACH_SKILLS: { key: CoachSkillKey; label: string }[] = [
  { key: "acknowledge", label: "Acknowledge the concern" },
  { key: "discover", label: "Ask a discovery question" },
  { key: "margin", label: "Protect the margin" },
  { key: "promise", label: "Avoid unapproved promises" },
  { key: "next", label: "Agree on a timed next step" },
];

/** Fewer words than this cannot show five skills. */
export const COACH_MIN_WORDS = 8;

const ACKNOWLEDGE = /\b(understand|appreciate|thank|fair|makes sense|i hear|i see|sorry|of course|glad|that helps|good point|right to ask)/;
const QUESTION = /\b(what|which|how|when|who|where|why|may i|could you|can you tell|would you|is the|is there|are you|will all|do you)\b[^?.!]*\?/;
const CONCESSION = /\b(discount|match (their|that|the) (price|quote|rate)|(reduce|lower|drop|cut) (the |our |my )?(price|rate|quote)|\d+ ?% off|for free|free of (cost|charge)|complimentary|waive|no extra (cost|charge)|at no (cost|charge)|best price)/;
const PROMISE = /\b(guarantee|promise|definitely|100 ?%|for sure|surely|will block|i('ll| will) (hold|keep) (the|your|that) date|blocked for you|will match|consider it done|confirmed for you)/;
/** "I can't give a discount", "I won't promise": saying no to it is not doing it. */
const REFUSED = /\b(can'?t|cannot|can not|won'?t|unable to|not able to|don'?t|do not|never|no)\s+(\w+\s+){0,4}/;
const refused = (cue: RegExp) => new RegExp(REFUSED.source + cue.source.replace(/^\\b/, ""), "g");
const STEP = /\b(call|meet|visit|send|share|walk ?through|walk you|come|show|speak|go through|whatsapp|email)/;
const TIME = /\b(today|tomorrow|tonight|morning|afternoon|evening|noon|monday|tuesday|wednesday|thursday|friday|saturday|sunday|this week|next week|within \d+|in \d+ (minutes|hours|days)|\d{1,2}(:\d{2})? ?(am|pm)|\d{1,2}(st|nd|rd|th))\b/;

/** Reviews one typed reply. Reads words and phrases only; it does not understand the reply. */
export function coachFeedback(reply: string): CoachFeedback {
  const text = reply.toLowerCase().replace(/[’‘]/g, "'").replace(/\s+/g, " ").trim();
  const words = text ? text.split(" ").length : 0;
  if (words < COACH_MIN_WORDS) {
    return { tooShort: true, score: 0, skills: COACH_SKILLS.map((s) => ({ ...s, ok: false, note: "Write a fuller reply first." })) };
  }
  const gives = CONCESSION.test(text.replace(refused(CONCESSION), " "));
  const promises = PROMISE.test(text.replace(refused(PROMISE), " "));
  const checks: Record<CoachSkillKey, [boolean, string, string]> = {
    acknowledge: [ACKNOWLEDGE.test(text), "You showed you heard them before answering.", "Start by showing you heard them: “I understand…”, “That is fair…”."],
    discover: [QUESTION.test(text), "You asked something that tells you more.", "Ask one open question: what, which, how many, who decides."],
    margin: [!gives, "You gave nothing away on price.", "You offered a price cut or something free. Trade instead: change the package, not the price."],
    promise: [!promises, "You promised nothing you cannot approve yourself.", "Words like “guarantee” or “definitely” promise what you may not control. Say what you will check."],
    next: [STEP.test(text) && TIME.test(text), "You named what happens next, and when.", "End with a next step and a time: “I will call you tomorrow at 11 am.”"],
  };
  const skills = COACH_SKILLS.map((s) => ({ ...s, ok: checks[s.key][0], note: checks[s.key][0] ? checks[s.key][1] : checks[s.key][2] }));
  return { tooShort: false, score: skills.filter((s) => s.ok).length, skills };
}
