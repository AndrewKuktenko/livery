curl -sS --fail-with-body "${LIVERY_RENDER_URL:?Set LIVERY_RENDER_URL to the Render server}/v1/render" \
  -H "Authorization: Bearer $LIVERY_SDK_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "template": "booking.confirmed",
    "workspace": "fernwick-house",
    "locale": "fr-CA",
    "data": { "firstName": "Ada", "reference": "B-1042", "checkIn": "2027-05-12", "nights": 3 }
  }'
