CREATE TABLE IF NOT EXISTS api_idempotency (
  actor_user_id VARCHAR(64) NOT NULL,
  idempotency_key VARCHAR(100) NOT NULL,
  operation VARCHAR(80) NOT NULL,
  request_hash CHAR(64) NOT NULL,
  response_status SMALLINT UNSIGNED NOT NULL,
  response_json JSON NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  expires_at DATETIME(3) NOT NULL,
  PRIMARY KEY (actor_user_id, idempotency_key),
  CONSTRAINT fk_idempotency_actor FOREIGN KEY (actor_user_id) REFERENCES users(id),
  INDEX idx_idempotency_expiry (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
