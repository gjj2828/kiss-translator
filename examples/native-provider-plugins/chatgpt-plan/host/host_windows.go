package main

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"
)

const productDir = "KISSNativeChatGPTProvider"
const hostName = "com.kissnative.provider.chatgpt_plan"
const executableName = "kiss-plan-host.exe"

func productPath() (string, error) {
	path := os.Getenv("LOCALAPPDATA")
	if !filepath.IsAbs(path) {
		return "", errors.New("LOCALAPPDATA unavailable")
	}
	return filepath.Join(path, productDir), nil
}

func secureStore(profile string) (stateStore, error) {
	path, err := productPath()
	if err != nil {
		return nil, err
	}
	return diskStore{dir: filepath.Join(path, "credentials", profile)}, nil
}

func cryptData(data []byte, decrypt bool) ([]byte, error) {
	if len(data) == 0 {
		return nil, errors.New("empty vault file")
	}
	input := windows.DataBlob{Size: uint32(len(data)), Data: &data[0]}
	var output windows.DataBlob
	var err error
	// 不使用 LOCAL_MACHINE，密文只能由当前 Windows 用户解密。
	if decrypt {
		err = windows.CryptUnprotectData(&input, nil, nil, 0, nil, windows.CRYPTPROTECT_UI_FORBIDDEN, &output)
	} else {
		err = windows.CryptProtectData(&input, nil, nil, 0, nil, windows.CRYPTPROTECT_UI_FORBIDDEN, &output)
	}
	if err != nil {
		return nil, err
	}
	defer windows.LocalFree(windows.Handle(uintptr(unsafe.Pointer(output.Data))))
	if output.Size > maxState {
		return nil, errors.New("vault size limit")
	}
	return append([]byte(nil), unsafe.Slice(output.Data, output.Size)...), nil
}

func protect(data []byte) ([]byte, error)   { return cryptData(data, false) }
func unprotect(data []byte) ([]byte, error) { return cryptData(data, true) }

func replaceFile(src, dst string) error {
	from, err := windows.UTF16PtrFromString(src)
	if err != nil {
		return err
	}
	to, err := windows.UTF16PtrFromString(dst)
	if err != nil {
		return err
	}
	return windows.MoveFileEx(from, to, windows.MOVEFILE_REPLACE_EXISTING|windows.MOVEFILE_WRITE_THROUGH)
}

func lockFile(ctx context.Context, path string) (func(), error) {
	f, err := os.OpenFile(path, os.O_RDWR|os.O_CREATE, 0600)
	if err != nil {
		return nil, err
	}
	h := windows.Handle(f.Fd())
	overlapped := windows.Overlapped{}
	for {
		err = windows.LockFileEx(h, windows.LOCKFILE_EXCLUSIVE_LOCK|windows.LOCKFILE_FAIL_IMMEDIATELY, 0, 1, 0, &overlapped)
		if err == nil {
			return func() {
				_ = windows.UnlockFileEx(h, 0, 1, 0, &overlapped)
				_ = f.Close()
			}, nil
		}
		if !errors.Is(err, windows.ERROR_LOCK_VIOLATION) {
			f.Close()
			return nil, err
		}
		select {
		case <-ctx.Done():
			f.Close()
			return nil, ctx.Err()
		case <-time.After(40 * time.Millisecond):
		}
	}
}

func openBrowser(authURL string) error {
	verb, _ := windows.UTF16PtrFromString("open")
	target, err := windows.UTF16PtrFromString(authURL)
	if err != nil {
		return err
	}
	// URL 只交给系统的 HTTPS 处理器，不经过 cmd.exe 或日志。
	return windows.ShellExecute(0, verb, target, nil, nil, windows.SW_SHOWNORMAL)
}

var registryPaths = []string{
	`Software\Google\Chrome\NativeMessagingHosts\` + hostName,
	`Software\Microsoft\Edge\NativeMessagingHosts\` + hostName,
}

func installHost(install bool) error {
	base, err := productPath()
	if err != nil {
		return err
	}
	dir := filepath.Join(base, "host")
	if !install {
		for _, path := range registryPaths {
			if err := registry.DeleteKey(registry.CURRENT_USER, path); err != nil && !errors.Is(err, registry.ErrNotExist) {
				return err
			}
		}
		// 删除安装文件；保留账户映射，卸载脚本先通过扩展退出并撤销授权。
		return os.RemoveAll(dir)
	}
	if err := os.MkdirAll(dir, 0700); err != nil {
		return err
	}
	self, err := os.Executable()
	if err != nil {
		return err
	}
	target := filepath.Join(dir, executableName)
	if !strings.EqualFold(self, target) {
		binary, err := os.ReadFile(self)
		if err != nil {
			return err
		}
		if err := atomicWrite(target, binary); err != nil {
			return err
		}
	}
	path := filepath.Join(dir, "host.json")
	if err := atomicWrite(path, hostManifest(hostName, target)); err != nil {
		return err
	}
	for _, pathKey := range registryPaths {
		key, _, err := registry.CreateKey(registry.CURRENT_USER, pathKey, registry.SET_VALUE)
		if err != nil {
			return err
		}
		err = key.SetStringValue("", path)
		key.Close()
		if err != nil {
			return err
		}
	}
	fmt.Println("ChatGPT Plan provider installed for current user (Chrome/Edge).")
	return nil
}
