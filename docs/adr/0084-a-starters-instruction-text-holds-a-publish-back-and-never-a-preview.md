# A Starter's instruction text holds a publish back, and never a preview

The v3 app review published a new Blank email as it was made: subject "A message from us", preview text "Write the line inboxes show after the subject." and body "Write your message here.", with "Ready to send?" saying nothing to fix.

**A check, `starter_text`, at level error.** `@livery/compile` knows the Blank Starter's instruction text word for word (`STARTER_INSTRUCTIONS` in `ready.ts`, which `starters.ts` builds Blank from). A subject, a preview text or a text Element whose words are exactly one of them (tags and spacing aside, any case) is a `starter_text` error naming the email, and the block when it's one. Being an error, it refuses a publish, a Publish request and a common email's publish, and "Ready to send?" lists it under "Fix before publishing", each line opening the field or block.

**Only until the email is live.** The error is for an email that has never been published. Once an email is in the published Version (`DraftTemplate.live`, which the API sets from the Version a publish builds on), the same finding is a warning: "Ready to send?" lists it under Suggestions, and it holds back neither that email's other changes nor a Brand publish, which compiles every live email. An email that went out with one of the three sentences (published before this check, or changed back to it since) has already reached inboxes like that; refusing every later publish in the Workspace until someone rewrites it would stop unrelated work, the Brand's included, for a problem the publish wouldn't make worse.

**Not in a preview.** A preview compiles through the same `compileBundle`, where an error fails the compile, and a new email has to show before anyone has written it (the designer, Send test, the gallery's own picture of Blank). `CheckOptions.unfinished`, which the API sets for previews only, leaves `starter_text` out. A check run and a publish never set it.

**Blank's preview text starts empty.** The sentence that was its starting value is the placeholder of the editor's Preview text field instead, so an untouched one is just empty (the `preview_text` suggestion). The check still knows the old sentence, for emails made before this.

## Considered options

- **A warning ("Suggestion")**: the review asked for a block. Nobody means to send "Write your message here."
- **Mark Element Slots as untouched in the database**: exact, but a new column and writes on every edit, for three known sentences.
- **Check every Starter's sample copy**: the other Starters hold plausible copy ("Welcome aboard!") that some will keep on purpose. Their placeholder links already get a suggestion.

## Consequences

- An email already live with one of the three sentences gets a Suggestion on every publish that compiles it (its own, or the Brand's), and publishes. This replaces the first form of this decision, where it refused them all until rewritten.
- Someone can put an instruction sentence back into a live email and publish it; they're told, as a Suggestion.
- Tests that publish a Blank email as made must write a subject and a body first.
- A new instruction sentence in a Starter needs adding to `STARTER_INSTRUCTIONS`, or it publishes.
