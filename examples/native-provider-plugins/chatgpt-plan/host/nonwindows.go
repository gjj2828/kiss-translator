//go:build !windows

package main

import (
	"context"
	"errors"
)

var windowsRequired = errors.New("this native helper supports Windows only")

func protect([]byte) ([]byte, error)                   { return nil, windowsRequired }
func unprotect([]byte) ([]byte, error)                 { return nil, windowsRequired }
func secureStore(_ string) (stateStore, error)         { return nil, windowsRequired }
func replaceFile(string, string) error                 { return windowsRequired }
func lockFile(context.Context, string) (func(), error) { return nil, windowsRequired }
func openBrowser(string) error                         { return windowsRequired }
func installHost(bool) error                           { return windowsRequired }
