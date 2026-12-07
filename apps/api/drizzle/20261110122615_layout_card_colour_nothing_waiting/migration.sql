-- The card colour reaches Workspaces made before it with nothing waiting (docs/adr/0081). The
-- migration before this one gave every Workspace on the white-card default Layout the new default
-- as its draft, which a Workspace already published then showed as a Layout change nobody made.
-- Compile now reads the white-card default as the default it became, so those drafts go back to
-- what the Workspace publishes: where the draft is exactly the new default and the newest
-- Version's Layout is exactly the white-card one. A Workspace never published keeps the new
-- default (its starting point's); custom Layouts and every Version stay. Run again, it finds none.
UPDATE "layouts" AS "l"
SET "mjml" = replace("l"."mjml", '<mj-section background-color="{{ theme.cardColor }}">', '<mj-section background-color="#ffffff">')
WHERE "l"."mjml" = $layout$<mjml>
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
    <mj-section background-color="{{ theme.cardColor }}">
      <mj-column>
        <mj-text>{{ slot.body }}</mj-text>
      </mj-column>
    </mj-section>
  </mj-body>
</mjml>
$layout$
AND (
  SELECT "v"."source" ->> 'layout'
  FROM "versions" AS "v"
  WHERE "v"."workspace_id" = "l"."workspace_id"
  ORDER BY "v"."number" DESC
  LIMIT 1
) = $layout$<mjml>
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
