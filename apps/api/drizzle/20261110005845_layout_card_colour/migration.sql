-- The Brand sets the card's colour (docs/adr/0081): the default Layout's card section reads
-- `{{ theme.cardColor }}` in place of a fixed white. Every Workspace still on the default Layout
-- as it was gets the new one as its draft, so the Brand's card colour reaches its emails once its
-- Layout is published (a Workspace never published has nothing waiting: it's the starting
-- point's). With no card colour set the email is the same. Custom Layouts and Versions stay.
UPDATE "layouts"
SET "mjml" = replace("mjml", '<mj-section background-color="#ffffff">', '<mj-section background-color="{{ theme.cardColor }}">')
WHERE "mjml" = $layout$<mjml>
  <mj-head>
    <mj-title>{{ slot.subject }}</mj-title>
    {% if slot.preheader != "" %}<mj-preview>{{ slot.preheader }}</mj-preview>{% endif %}
    <mj-attributes>
      <mj-all font-family="{{ theme.fontFamily }}" />
      <mj-text color="{{ theme.textColor }}" font-size="16px" line-height="24px" />
    </mj-attributes>
    <mj-style>
      a { color: {{ theme.primaryColor }}; }
    </mj-style>
  </mj-head>
  <mj-body background-color="{{ theme.backgroundColor }}">
    <mj-section background-color="#ffffff">
      <mj-column>
        <mj-text>{{ slot.body }}</mj-text>
      </mj-column>
    </mj-section>
  </mj-body>
</mjml>
$layout$;
