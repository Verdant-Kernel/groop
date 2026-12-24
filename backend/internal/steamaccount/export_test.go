package steamaccount

// SetBeforeLock runs fn after Sync or due refresh snapshot the Platform Account and before they take the per-User lock.
func (m *Module) SetBeforeLock(fn func()) {
	m.beforeLock = fn
}
