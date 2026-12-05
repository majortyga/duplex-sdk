# Troubleshooting

Start from the `code` in the error body. `explain_error` gives the documented
meaning; this page is for symptoms that arrive without one.

| Symptom                                      | Likely cause                                                              | Check                                                                               |
| -------------------------------------------- | ------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `401 invalid_api_key`                        | Wrong or revoked key; test key used against a live project or the reverse | Key prefix; which project it belongs to                                             |
| `404 room_not_found` on a room you just made | The other kind of key (test vs live)                                      | Same key on create and read                                                         |
| `409 room_name_conflict`                     | An _active_ room has that name                                            | Get-or-create: list by name and status                                              |
| `409 identity_in_use`                        | Same identity already connected (second tab)                              | Decide: reject or replace                                                           |
| `402 insufficient_balance`                   | Free credit spent, balance empty                                          | `get_usage`, then top up in the console                                             |
| `429 rate_limit_exceeded`                    | Too many requests                                                         | Honour `Retry-After`; do not retry in a tight loop                                  |
| Joined, but nobody hears anything            | Remote audio not attached, or autoplay blocked                            | Render `CallAudio` / attach remote mic tracks; join from a click                    |
| Camera or mic prompt never appears           | Not HTTPS, or an iframe without permission                                | Serve over HTTPS; `allow="camera; microphone"` on iframes                           |
| Token rejected at join                       | Expired (minted too early), wrong room or wrong `url`                     | Mint at join time; return both `token` and `url`                                    |
| Webhook "signature failed"                   | Body was parsed before verifying; wrong secret; proxy re-encoded it       | Verify against the raw bytes; `verify_webhook`                                      |
| Webhook endpoint stops receiving             | Failing deliveries were dead-lettered                                     | Delivery log in the console; retry after fixing                                     |
| Recording stuck, no file                     | Still `active`, or storage not reachable                                  | `get_recording`; `test_storage`; `storage_misconfigured` / `storage_not_configured` |
| Download URL returns 410                     | The file was deleted (by hand or by retention)                            | `deleted_at` on the recording                                                       |
| Choppy video on a weak network               | Sender is publishing too high a quality                                   | Lower the capture quality / use the SDK's quality presets                           |

When it is still unclear, quote the `request_id` from the error: it matches the
operator's logs.
