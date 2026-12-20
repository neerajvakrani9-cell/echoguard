const outcomes = {
  likely: "Likely a scam",
  suspicious: "Suspicious — verify first",
  low: "Mostly not a scam based on the text provided",
  insufficient: "Not enough information",
};

const demands = /\b(?:pay|deposit|transfer|wire|send|give|share|divulge|enter|confirm|provide|submit|upload|buy|click|install|download|open|allow|verify|disclose|tell|read out|hand over)\b/i;
const coercion = /\b(?:act now|immediately|right now|today only|last chance|within \d+ (?:minute|hour)s?|account will be (?:blocked|frozen|closed)|arrest warrant|(?:be |get )arrested|do not tell anyone|don't tell anyone|keep (?:it|this) (?:a )?secret|swear you won.t tell|or else)\b/i;
const protective = /\b(?:never|do not|don['’]t|should not|must not|will not|won['’]t|would never|we never|avoid|refuse to|no need to)\s+(?:(?:ever|ask (?:you )?to|be asked to|ask (?:for )?|anyone to|anyone for)\s+)?(?:pay|deposit|transfer|wire|send|give|share|divulge|enter|confirm|provide|submit|upload|buy|click|install|download|open|allow|verify|offer|disclose|tell|read out|hand over)\b/i;
const educational = /\b(?:for example|examples? (?:of|that)|training exercise|security awareness|scammers? (?:may|often|sometimes|can|typically|ask (?:you )?to|tell (?:you )?to)|watch out for|beware of|if (?:a|an|anyone|someone|you receive|you are asked)|warning signs? (?:include|of))\b/i;
const reported = /\b(?:(?:he|she|they|the (?:caller|sender|message|email)|someone|a scammer) (?:said|wrote|sent|texted|asked|told|claimed|demanded)|(?:reported|it said)(?:\s|:))/i;
const quotation = /"[^"\n]+"|“[^”\n]+”|‘[^’\n]+’|(?<!\w)'[^'\n]+'(?!\w)|^>[^\n]*/gm;
const linkOrAttachment = /\b(?:https?:\/\/|www\.|bit\.ly\/|tinyurl\.com\/|shortened link|attached (?:file|document|invoice)|attachment|QR code|\w+\.(?:apk|exe|zip|html)\b)/i;
const upfront = /\b(?:up[ -]?front|advance fee|processing fee|activation fee|deposit|registration fee|verification fee|handling fee|tax fee|release fee|insurance fee)\b/i;
const rules = [
  ["employment", "Job offer with a payment demand", 5, /\b(?:job|employment|recruiter|hiring|interview|salary|work from home|training|onboarding)\b/i, upfront, "Verify the vacancy and recruiter using the employer’s official careers site."],
  ["credentials", "Request for sensitive credentials", 5, /\b(?:one[ -]time (?:password|code)|OTP|PIN|CVV|password|recovery code|security code|verification code|seed phrase|login code)\b/i, demands, "Keep credentials private. Contact the organization through its official channels."],
  ["banking", "Bank transfer or UPI request", 3, /\b(?:bank|banking|UPI|payment app|paytm|phonepe|gpay|wallet|account number|QR code)\b/i, /\b(?:pay|deposit|transfer|wire|send|share|approve|scan|authorize|collect request)\b/i, "Open your payment app independently and check the payee and whether money would leave your account."],
  ["identity", "Request to provide identity or KYC details", 3, /\b(?:KYC|Aadhaar|Aadhar|PAN card|passport|identity document|identity proof|social security|SSN)\b/i, demands, "Verify identity requests inside the organization’s official app or site."],
  ["investment", "Investment pitch with a fee or return claim", 5, /\b(?:invest(?:ment)?|crypto|trading|withdrawal|loan|returns|profits)\b/i, /\b(?:guaranteed|risk[ -]free|double|pay to unlock|upfront|release fee|advance fee|processing fee)\b/i, "Check the firm with the relevant regulator before sending funds."],
  ["advance_fee", "Payment requested up front", 3, upfront, demands, "Independently confirm what the fee is for and who would receive it."],
  ["prize", "Payment or details requested to claim a prize or refund", 4, /\b(?:prize|lottery|winner|won|cashback|refund|rebate|reward)\b/i, /\b(?:claim|pay|send|share|provide|verify|processing fee|tax|fee)\b/i, "Confirm the offer or refund directly with its issuer."],
  ["delivery", "Parcel or delivery message requesting action", 3, /\b(?:parcel|package|delivery|shipment|courier|customs)\b/i, /\b(?:pay|fee|update your address|click|verify|link|send money|scan)\b/i, "Enter the tracking number on the courier’s official site."],
  ["remote_support", "Request for remote access or screen sharing", 5, /\b(?:AnyDesk|TeamViewer|Quick Assist|remote access|remote support|screen shar(?:e|ing)|share your screen)\b/i, /\b(?:install|download|allow|give|grant|share|open|connect|start)\b/i, "End the remote session and contact support through a channel you found yourself."],
  ["authority", "Claimed authority paired with a demand or threat", 4, /\b(?:police|government|tax office|income tax|IRS|RBI|court|regulator|customs|fraud department|bank officer)\b/i, /\b(?:arrest|fine|warrant|pay|transfer|deposit|share|fee|penalty|blocked)\b/i, "Call the agency or institution using its official number."],
  ["pressure", "Urgency, threats, or secrecy", 2, coercion, /./, "Pause and verify the claim before responding."],
  ["emotional", "Emergency or relationship claim paired with a demand", 4, /\b(?:emergency|accident|hospital|family|mom|dad|son|daughter|love you|if you love me|stranded)\b/i, /\b(?:pay|send|transfer|wire|need money|gift cards?)\b/i, "Reach the person at a number you already know and verify the story."],
  ["link", "Prompt to open a link or attachment", 2, linkOrAttachment, /\b(?:click|open|download|install|log in|sign in|verify|scan|enter)\b/i, "Navigate to the official site yourself and check with the sender before opening files."],
];

function passages(text) {
  const quotes = [...text.matchAll(quotation)].map((match) => ({
    start: match.index,
    end: match.index + match[0].length,
    excerpt: match[0],
  }));
  return [...text.matchAll(/[^\n;]+?(?:[.!?]+(?=\s|$)|(?=[;\n]|$))/g)]
    .map((match) => ({ start: match.index, end: match.index + match[0].length, excerpt: match[0] }))
    .flatMap((clause) => {
      const overlapping = quotes.filter(({ start, end }) => start < clause.end && end > clause.start);
      if (!overlapping.length) return [{ ...clause, context: "direct" }];
      const result = [];
      let cursor = clause.start;
      for (const quote of overlapping) {
        if (quote.start > cursor) {
          result.push({ excerpt: text.slice(cursor, quote.start), context: "direct" });
        }
        if (quote.start >= clause.start) result.push({ excerpt: quote.excerpt, context: "reported" });
        cursor = Math.max(cursor, quote.end);
      }
      if (cursor < clause.end) result.push({ excerpt: text.slice(cursor, clause.end), context: "direct" });
      return result;
    });
}

export function analyzeTranscript(text) {
  const current = typeof text === "string" ? text.trim() : "";
  const findings = new Map();
  for (const passage of passages(current)) {
    const excerpt = passage.excerpt.trim();
    const context = passage.context === "reported" || reported.test(excerpt)
      ? "reported"
      : protective.test(excerpt) || educational.test(excerpt) ? "educational" : "direct";
    for (const [id, label, weight, topic, action, nextStep] of rules) {
      if (!topic.test(excerpt) || !action.test(excerpt)) continue;
      const prior = findings.get(id);
      if (prior && (prior.context === "direct" || context !== "direct")) continue;
      findings.set(id, { id, label, context, excerpt, nextStep, weight: context === "direct" ? weight : 0 });
    }
  }

  const direct = [...findings.values()].filter((finding) => finding.context === "direct");
  const strongest = Math.max(0, ...direct.map(({ weight }) => weight));
  const supporting = direct.filter(({ id }) => id === "pressure" || id === "link").length;
  const outcome = strongest >= 5 || (strongest >= 3 && supporting) ? "likely"
    : strongest ? "suspicious" : current.split(/\s+/u).length < 4 ? "insufficient" : "low";
  return {
    outcome,
    assessment: outcomes[outcome],
    findings: [...findings.values()].map(({ weight: _weight, ...finding }) => finding),
    verificationSteps: [...new Set(direct.map(({ nextStep }) => nextStep))],
    limitations: "English-language rules can miss scams and misread unusual phrasing, sarcasm, negation, or quotations. Verify independently.",
  };
}
