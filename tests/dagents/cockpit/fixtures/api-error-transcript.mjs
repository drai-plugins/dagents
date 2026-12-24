// Made-up records in the form of a session transcript, around a turn that
// ended on an API error: the last model record, the synthetic record with
// isApiErrorMessage, and the record written after it.
export default [
  {
    "parentUuid": "10000000-0000-4000-8000-000000000001",
    "isSidechain": false,
    "message": {
      "model": "claude-opus-5-5",
      "id": "msg_example1",
      "type": "message",
      "role": "assistant",
      "content": [
        {
          "type": "thinking",
          "thinking": "The import test fails on the base, "
        }
      ],
      "container": null,
      "stop_reason": "end_turn",
      "stop_sequence": null,
      "stop_details": null,
      "usage": {
        "input_tokens": 2,
        "cache_creation_input_tokens": 3000,
        "cache_read_input_tokens": 300000,
        "output_tokens": 10,
        "output_tokens_details": {
          "thinking_tokens": 0
        },
        "server_tool_use": {
          "web_search_requests": 0,
          "web_fetch_requests": 0
        },
        "service_tier": "standard",
        "cache_creation": {
          "ephemeral_1h_input_tokens": 3000,
          "ephemeral_5m_input_tokens": 0
        },
        "inference_geo": "global",
        "iterations": [],
        "speed": "standard",
        "fallback_credit": null
      },
      "input_transformations": [],
      "diagnostics": null,
      "context_management": null
    },
    "thinkingDurationMs": 8,
    "thinkingDisplay": "updates",
    "apiBlockIndex": 1,
    "requestId": "req_example1",
    "requestRef": "10000000-0000-4000-8000-000000000005",
    "requestedModel": "claude-opus-5-5",
    "promptCacheRequested": "1h",
    "type": "assistant",
    "uuid": "10000000-0000-4000-8000-000000000002",
    "timestamp": "2026-01-02T03:04:00.687Z",
    "advisorModel": "claude-fable-5-2",
    "effort": "high",
    "perTurnEffort": "high",
    "madeBy": "model",
    "session_id": "10000000-0000-4000-8000-00000000000b",
    "sessionId": "10000000-0000-4000-8000-00000000000a"
  },
  {
    "parentUuid": "10000000-0000-4000-8000-000000000002",
    "isSidechain": false,
    "type": "assistant",
    "uuid": "10000000-0000-4000-8000-000000000003",
    "timestamp": "2026-01-02T03:04:07.751Z",
    "message": {
      "diagnostics": null,
      "id": "10000000-0000-4000-8000-000000000004",
      "container": null,
      "model": "<synthetic>",
      "role": "assistant",
      "stop_details": null,
      "stop_reason": "stop_sequence",
      "stop_sequence": "",
      "type": "message",
      "usage": {
        "output_tokens_details": null,
        "input_tokens": 0,
        "output_tokens": 0,
        "cache_creation_input_tokens": 0,
        "cache_read_input_tokens": 0,
        "server_tool_use": {
          "web_search_requests": 0,
          "web_fetch_requests": 0
        },
        "service_tier": null,
        "cache_creation": {
          "ephemeral_1h_input_tokens": 0,
          "ephemeral_5m_input_tokens": 0
        },
        "inference_geo": null,
        "iterations": null,
        "speed": null,
        "fallback_credit": null
      },
      "content": [
        {
          "type": "text",
          "text": "API Error: Connection lost mid-response. The response above may be incomplete."
        }
      ],
      "context_management": null
    },
    "apiError": "connection_failed",
    "error": "server_error",
    "truncatedAfterOutput": true,
    "isApiErrorMessage": true,
    "streamCutCause": "stale_connection",
    "madeBy": "model",
    "session_id": "10000000-0000-4000-8000-00000000000b",
    "sessionId": "10000000-0000-4000-8000-00000000000a"
  },
  {
    "type": "last-prompt",
    "lastPrompt": "Continue the auto run.",
    "leafUuid": "10000000-0000-4000-8000-000000000003",
    "sessionId": "10000000-0000-4000-8000-00000000000a"
  }
]
