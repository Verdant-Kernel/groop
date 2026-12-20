package live

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"time"
)

func doBytes(ctx context.Context, client *http.Client, req *http.Request, limit int64) ([]byte, int, string, error) {
	var lastErr error
	var lastStatus int
	var lastType string
	for attempt := 0; attempt <= maxRetries; attempt++ {
		if attempt > 0 {
			select {
			case <-ctx.Done():
				return nil, lastStatus, lastType, ctx.Err()
			case <-time.After(time.Duration(attempt) * 200 * time.Millisecond):
			}
		}
		cloned := req.Clone(ctx)
		if req.Body != nil && req.GetBody != nil {
			body, err := req.GetBody()
			if err != nil {
				return nil, 0, "", err
			}
			cloned.Body = body
		}
		resp, err := client.Do(cloned)
		if err != nil {
			lastErr = err
			continue
		}
		payload, readErr := io.ReadAll(io.LimitReader(resp.Body, limit))
		_ = resp.Body.Close()
		contentType := resp.Header.Get("Content-Type")
		if readErr != nil {
			lastErr = readErr
			lastStatus = resp.StatusCode
			lastType = contentType
			continue
		}
		if resp.StatusCode == http.StatusTooManyRequests || resp.StatusCode >= 500 {
			lastErr = fmt.Errorf("status %d", resp.StatusCode)
			lastStatus = resp.StatusCode
			lastType = contentType
			continue
		}
		return payload, resp.StatusCode, contentType, nil
	}
	return nil, lastStatus, lastType, lastErr
}
