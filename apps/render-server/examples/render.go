package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"time"
)

type RenderRequest struct {
	Template  string         `json:"template"`
	Workspace string         `json:"workspace,omitempty"`
	Locale    string         `json:"locale,omitempty"`
	Data      map[string]any `json:"data"`
}

type Address struct {
	Name    string `json:"name"`
	Address string `json:"address"`
}

type RenderedEmail struct {
	Subject string   `json:"subject"`
	HTML    string   `json:"html"`
	Text    string   `json:"text"`
	From    *Address `json:"from,omitempty"`
	ReplyTo *Address `json:"replyTo,omitempty"`
	Version int      `json:"version"`
	Locale  string   `json:"locale"`
}

type RenderError struct {
	Code    string `json:"code"`
	Message string `json:"message"`
}

func (e *RenderError) Error() string { return e.Code + ": " + e.Message }

var client = &http.Client{Timeout: 10 * time.Second}

func render(request RenderRequest) (*RenderedEmail, error) {
	url := os.Getenv("LIVERY_RENDER_URL")
	if url == "" {
		return nil, fmt.Errorf("set LIVERY_RENDER_URL to the Render server")
	}
	body, err := json.Marshal(request)
	if err != nil {
		return nil, err
	}
	req, err := http.NewRequest(http.MethodPost, url+"/v1/render", bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+os.Getenv("LIVERY_SDK_KEY"))
	req.Header.Set("Content-Type", "application/json")
	res, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		var failure struct{ Error RenderError }
		if err := json.NewDecoder(res.Body).Decode(&failure); err != nil {
			return nil, err
		}
		return nil, &failure.Error
	}
	var email RenderedEmail
	return &email, json.NewDecoder(res.Body).Decode(&email)
}

func main() {
	email, err := render(RenderRequest{
		Template:  "booking.confirmed",
		Workspace: "fernwick-house",
		Locale:    "fr-CA",
		Data:      map[string]any{"firstName": "Ada", "reference": "B-1042", "checkIn": "2027-05-12", "nights": 3},
	})
	if err != nil {
		fmt.Fprintln(os.Stderr, err) // a *RenderError's Code is stable: template_not_found, …
		os.Exit(1)
	}
	// Hand email.Subject, email.HTML, email.Text, email.From and email.ReplyTo (nil when the
	// Theme sets none) to your mailer.
	fmt.Println(email.Subject)
	fmt.Printf("Version %d, locale %s\n", email.Version, email.Locale)
}
