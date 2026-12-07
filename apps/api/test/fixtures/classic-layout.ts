/**
 * The default Layout before ADR 0049 made it a shell: the Theme's logo, header image and footer
 * around the body. Tests of what a Layout does with the Theme (inheritance, Locks, Shared Slots
 * placed under the footer) give their Workspace this one, as a custom Layout, which keeps
 * working.
 */
export const CLASSIC_LAYOUT = `<mjml>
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
    <mj-section border-top="4px solid {{ theme.primaryColor }}" background-color="#ffffff">
      <mj-column>
        {% if theme.logoUrl != "" %}<mj-image src="{{ theme.logoUrl }}" alt="{{ theme.senderName }}" width="120px" align="left" />{% endif %}
        {% if theme.headerImageUrl != "" %}<mj-image src="{{ theme.headerImageUrl }}" alt="" />{% endif %}
        <mj-text>{{ slot.body }}</mj-text>
      </mj-column>
    </mj-section>
    <mj-section>
      <mj-column>
        <mj-text font-size="12px" color="#6b7280">{{ theme.footer }}</mj-text>
      </mj-column>
    </mj-section>
  </mj-body>
</mjml>
`;

/** `createWorkspace` options for a Workspace on the classic Layout. */
export const classic = { layout: CLASSIC_LAYOUT };
