<?php

$renderUrl = getenv('LIVERY_RENDER_URL') ?: throw new RuntimeException('Set LIVERY_RENDER_URL to the Render server');

class RenderError extends Exception
{
    public function __construct(public readonly string $errorCode, string $message)
    {
        parent::__construct("$errorCode: $message");
    }
}

function render(string $template, array $data, ?string $workspace = null, ?string $locale = null): array
{
    global $renderUrl;
    $body = array_filter(
        ['template' => $template, 'data' => $data, 'workspace' => $workspace, 'locale' => $locale],
        fn ($value) => $value !== null,
    );
    $request = curl_init("$renderUrl/v1/render");
    curl_setopt_array($request, [
        CURLOPT_POST => true,
        CURLOPT_POSTFIELDS => json_encode($body),
        CURLOPT_HTTPHEADER => [
            'Authorization: Bearer ' . getenv('LIVERY_SDK_KEY'),
            'Content-Type: application/json',
        ],
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_TIMEOUT => 10,
    ]);
    $response = curl_exec($request);
    if ($response === false) {
        throw new RuntimeException(curl_error($request));
    }
    $status = curl_getinfo($request, CURLINFO_RESPONSE_CODE);
    $result = json_decode($response, true);
    if ($status !== 200) {
        throw new RenderError($result['error']['code'], $result['error']['message']);
    }
    return $result;
}

try {
    $email = render(
        'booking.confirmed',
        ['firstName' => 'Ada', 'reference' => 'B-1042', 'checkIn' => '2027-05-12', 'nights' => 3],
        workspace: 'fernwick-house',
        locale: 'fr-CA',
    );
} catch (RenderError $error) {
    fwrite(STDERR, $error->getMessage() . "\n"); // $error->errorCode is stable: template_not_found, …
    exit(1);
}

// Hand $email['subject'], $email['html'], $email['text'], $email['from'] and
// $email['replyTo'] ?? null to your mailer: both are ['name'?, 'address'].
echo $email['subject'], "\n";
echo "Version {$email['version']}, locale {$email['locale']}\n";
