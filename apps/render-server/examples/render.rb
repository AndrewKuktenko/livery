require "json"
require "net/http"

RENDER_URL = ENV.fetch("LIVERY_RENDER_URL")

class RenderError < StandardError
  attr_reader :code

  def initialize(code, message)
    super("#{code}: #{message}")
    @code = code
  end
end

def render(template, data, workspace: nil, locale: nil)
  uri = URI("#{RENDER_URL}/v1/render")
  body = { template: template, data: data, workspace: workspace, locale: locale }.compact
  response = Net::HTTP.post(
    uri,
    body.to_json,
    "Authorization" => "Bearer #{ENV.fetch("LIVERY_SDK_KEY")}",
    "Content-Type" => "application/json",
  )
  result = JSON.parse(response.body)
  raise RenderError.new(result["error"]["code"], result["error"]["message"]) unless response.is_a?(Net::HTTPSuccess)

  result
end

begin
  email = render(
    "booking.confirmed",
    { firstName: "Ada", reference: "B-1042", checkIn: "2027-05-12", nights: 3 },
    workspace: "fernwick-house",
    locale: "fr-CA",
  )
rescue RenderError => error
  warn error.message # error.code is stable: template_not_found, invalid_data, …
  exit 1
end

# Hand email["subject"], email["html"], email["text"], email["from"] and email["replyTo"]
# (nil when the Theme sets none) to your mailer: both are { "name"?, "address" }.
puts email["subject"]
puts "Version #{email["version"]}, locale #{email["locale"]}"
