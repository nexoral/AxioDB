package cmd

import (
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"
	"time"

	"github.com/nexoral/axiodb-cli/pkg/serve"
	"github.com/spf13/cobra"
)

const bunInstallTimeout = 10 * time.Minute

// adminPasswordEnv is read by the generated server.js to seed the admin account.
const adminPasswordEnv = "AXIODB_ADMIN_PASSWORD"

var serveCmd = &cobra.Command{
	Use:   "serve <http|tcp|tcp-auth|mcp|full> [password]",
	Short: "Start a temporary local AxioDB server",
	Long: `Start a temporary local AxioDB server.

The optional password seeds the shared admin account so logins work immediately,
instead of the default admin/admin, which TCP refuses until the password is changed
through the HTTP API or Desktop GUI.

tcp-auth requires it - it has no HTTP surface, so the seeded password could never be
rotated and every TCP login would be rejected. http and full make it optional, since
the control server can rotate it. tcp and mcp create no admin account and reject it.`,
	Args:      cobra.RangeArgs(1, 2),
	ValidArgs: []string{"http", "tcp", "tcp-auth", "mcp", "full"},
	RunE: func(cmd *cobra.Command, args []string) error {
		var password string
		if len(args) == 2 {
			password = args[1]
		}
		return runServe(cmd, args[0], password)
	},
}

func init() {
	rootCmd.AddCommand(serveCmd)
}

func runServe(cmd *cobra.Command, modeName, password string) (runErr error) {
	config, err := serve.ParseMode(modeName)
	if err != nil {
		return err
	}
	if err := validatePassword(config, password); err != nil {
		return err
	}

	output := cmd.OutOrStdout()
	errorOutput := cmd.ErrOrStderr()
	ctx := cmd.Context()

	fmt.Fprintf(output, "AxioDB local server · %s mode\n", strings.ToUpper(string(config.Mode)))
	fmt.Fprintln(output, "────────────────────────────────────────")
	fmt.Fprintln(output, "Preparing runtime")
	bunPath, err := serve.EnsureBun(ctx, output)
	if err != nil {
		return err
	}

	tempDir, err := os.MkdirTemp("", "axiodb-serve-")
	if err != nil {
		return fmt.Errorf("create temporary server directory: %w", err)
	}
	defer func() {
		if cleanupErr := os.RemoveAll(tempDir); cleanupErr != nil {
			if runErr == nil {
				runErr = fmt.Errorf("remove temporary server directory %q: %w", tempDir, cleanupErr)
			} else {
				fmt.Fprintf(errorOutput, "Warning: failed to remove temporary server directory %q: %v\n", tempDir, cleanupErr)
			}
		}
	}()

	scriptPath := filepath.Join(tempDir, "server.js")
	if err := os.WriteFile(scriptPath, []byte(serve.ServerScript(config)), 0600); err != nil {
		return fmt.Errorf("write temporary server.js: %w", err)
	}

	fmt.Fprintf(output, "Data directory  %s\n", filepath.Join(tempDir, "AxioDB"))
	fmt.Fprintln(output, "Installing server package")
	if err := installAxioDB(ctx, bunPath, tempDir, output, errorOutput); err != nil {
		return err
	}

	child := exec.Command(bunPath, scriptPath)
	child.Dir = tempDir
	child.Stdout = output
	child.Stderr = errorOutput
	child.Env = os.Environ()
	if config.TCP {
		child.Env = append(child.Env, "AXIODB_TCP=true")
	}
	if config.MCP {
		child.Env = append(child.Env, "AXIODB_MCP=true")
	}
	// Passed via the environment so the credential is not written to server.js.
	if password != "" {
		child.Env = append(child.Env, adminPasswordEnv+"="+password)
	}

	signals := make(chan os.Signal, 1)
	signal.Notify(signals, os.Interrupt, syscall.SIGTERM)
	defer signal.Stop(signals)

	fmt.Fprintln(output, "Starting enabled services")
	if err := child.Start(); err != nil {
		return fmt.Errorf("start Bun server: %w", err)
	}

	childDone := make(chan error, 1)
	go func() {
		childDone <- child.Wait()
	}()

	startupContext, cancelStartup := context.WithTimeout(ctx, serve.ReadinessTimeout)
	defer cancelStartup()
	if err := serve.WaitForReady(startupContext, config, childDone, signals); err != nil {
		stopErr := stopChild(child, childDone)
		if stopErr != nil && !isExpectedProcessExit(stopErr) {
			return errors.Join(err, fmt.Errorf("stop failed server: %w", stopErr))
		}
		if errors.Is(err, serve.ErrInterrupted) {
			fmt.Fprintln(output, "\nStopping server")
			fmt.Fprintln(output, "Removing temporary data")
			return nil
		}
		return err
	}

	printReady(output, config, password)
	fmt.Fprintln(output, "Press Ctrl+C to stop the server and remove its temporary data.")

	select {
	case received := <-signals:
		fmt.Fprintf(output, "\nReceived %s · stopping server\n", received)
		if err := stopChild(child, childDone); err != nil && !isExpectedProcessExit(err) {
			return fmt.Errorf("stop server: %w", err)
		}
		fmt.Fprintln(output, "Removing temporary data")
		return nil
	case err := <-childDone:
		if err != nil && !isExpectedProcessExit(err) {
			return fmt.Errorf("server stopped unexpectedly: %w", err)
		}
		fmt.Fprintln(output, "Removing temporary data")
		return nil
	}
}

func installAxioDB(ctx context.Context, bunPath, tempDir string, output, errorOutput io.Writer) error {
	installContext, cancel := context.WithTimeout(ctx, bunInstallTimeout)
	defer cancel()

	command := exec.CommandContext(
		installContext,
		bunPath,
		"add",
		"axiodb",
	)
	command.Dir = tempDir
	command.Stdout = output
	command.Stderr = errorOutput
	if err := command.Run(); err != nil {
		return fmt.Errorf("install axiodb with bun in temporary server directory: %w", err)
	}
	return nil
}

func validatePassword(config serve.ModeConfig, password string) error {
	if config.NeedsPassword() && password == "" {
		// tcp-auth has no HTTP surface, so the seeded admin/admin could never be
		// rotated - TCP would reject every login. Fail here instead of handing back
		// a port nobody can authenticate to.
		return fmt.Errorf("%q mode requires a password, because TCP refuses the seeded %s/%s account and there is no HTTP surface to change it",
			config.Mode, serve.DefaultAdminUsername, serve.DefaultAdminPassword)
	}
	if password == "" {
		return nil
	}
	if !config.SeesAuth() {
		return fmt.Errorf("a password needs an admin account, which %q mode never creates", config.Mode)
	}
	if password == serve.DefaultAdminPassword {
		return fmt.Errorf("password must differ from the default %q, otherwise TCP refuses the account", serve.DefaultAdminPassword)
	}
	return nil
}

func printReady(output io.Writer, config serve.ModeConfig, password string) {
	fmt.Fprintln(output, "\nServer ready")
	fmt.Fprintln(output, "────────────────────────────────────────")
	if config.HasHTTP() {
		fmt.Fprintf(output, "  HTTP API   http://localhost:%d/api\n", serve.HTTPPort)
	}
	if config.HasTCP() {
		fmt.Fprintf(output, "  TCP        axiodb://localhost:%d\n", serve.TCPPort)
		if config.TCPAuth {
			fmt.Fprintln(output, "  TCP access authenticated")
		}
	}
	if config.HasMCP() {
		fmt.Fprintf(output, "  MCP        http://localhost:%d\n", serve.MCPPort)
	}
	if password == "" && config.UsesTCPAuth() {
		// http/full have a control server to rotate through; tcp-auth now requires a
		// password, so it can never reach this branch.
		fmt.Fprintf(output, "  Admin      %s / %s · change this password in the HTTP API or desktop app before using TCP\n",
			serve.DefaultAdminUsername, serve.DefaultAdminPassword)
	}
}

func stopChild(child *exec.Cmd, childDone <-chan error) error {
	if child.Process == nil {
		return nil
	}
	if child.ProcessState != nil {
		return nil
	}

	if err := child.Process.Signal(os.Interrupt); err != nil {
		if killErr := child.Process.Kill(); killErr != nil {
			return errors.Join(err, killErr)
		}
	}

	select {
	case err := <-childDone:
		return err
	case <-time.After(5 * time.Second):
		if err := child.Process.Kill(); err != nil {
			return fmt.Errorf("force-stop Bun server: %w", err)
		}
		return <-childDone
	}
}

func isExpectedProcessExit(err error) bool {
	if err == nil {
		return true
	}
	var exitError *exec.ExitError
	if !errors.As(err, &exitError) {
		return false
	}
	if status := exitError.ProcessState.ExitCode(); status == 0 {
		return true
	}
	message := strings.ToLower(err.Error())
	return strings.Contains(message, "signal: interrupt") ||
		strings.Contains(message, "signal: terminated") ||
		strings.Contains(message, "signal: killed")
}
