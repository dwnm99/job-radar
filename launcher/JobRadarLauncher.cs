using System;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Reflection;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Forms;

[assembly: AssemblyTitle("Job Radar")]
[assembly: AssemblyDescription("One-click launcher for Job Radar")]
[assembly: AssemblyProduct("Job Radar")]
[assembly: AssemblyVersion("0.1.0.0")]
[assembly: AssemblyFileVersion("0.1.0.0")]

internal static class JobRadarLauncher
{
    private const int MinNodeMajor = 24;
    private const int DefaultPort = 3000;

    [STAThread]
    private static int Main(string[] args)
    {
        bool openBrowser = !Array.Exists(args, delegate(string a)
        {
            return string.Equals(a, "--no-browser", StringComparison.OrdinalIgnoreCase);
        });

        string appDir = AppDomain.CurrentDomain.BaseDirectory.TrimEnd(
            Path.DirectorySeparatorChar,
            Path.AltDirectorySeparatorChar
        );
        if (!File.Exists(Path.Combine(appDir, "package.json")))
        {
            ShowError(
                "Could not find package.json next to Job Radar.exe.\n\n" +
                "Keep Job Radar.exe inside the job-radar folder (create a Desktop shortcut instead of moving the .exe)."
            );
            return 1;
        }

        int port = ReadPortFromEnv(Path.Combine(appDir, ".env"));
        string url = "http://127.0.0.1:" + port;
        string healthUrl = url + "/api/health";

        // Fast path: if server is already running, just open the dashboard
        if (IsServerReady(healthUrl))
        {
            if (openBrowser) OpenUrl(url);
            return 0;
        }

        string nodeError;
        if (!CheckNodeAndNpm(appDir, out nodeError))
        {
            ShowError(nodeError);
            return 1;
        }

        string dataDir = Path.Combine(appDir, "data");
        Directory.CreateDirectory(dataDir);

        bool needsInstall = NeedsNpmInstall(appDir);
        bool needsBuild = needsInstall || NeedsWebBuild(appDir);

        if (needsInstall || needsBuild)
        {
            string buildLog = Path.Combine(dataDir, "build.log");
            if (File.Exists(buildLog))
            {
                try { File.Delete(buildLog); } catch { }
            }

            if (needsInstall)
            {
                int exitCode = RunVisibleSetupCommand(
                    appDir,
                    "Installing Job Radar dependencies (first-time setup)...",
                    "npm install",
                    false
                );
                if (exitCode != 0)
                {
                    ShowError(
                        "Dependency installation (npm install) failed with exit code " + exitCode + ".\n\n" +
                        "Check " + buildLog + " for details."
                    );
                    return 1;
                }
            }

            if (needsBuild)
            {
                int exitCode = RunVisibleSetupCommand(
                    appDir,
                    "Building Job Radar dashboard...",
                    "npm run build",
                    needsInstall
                );
                if (exitCode != 0)
                {
                    ShowError(
                        "Building Job Radar (npm run build) failed with exit code " + exitCode + ".\n\n" +
                        "Check " + buildLog + " for details."
                    );
                    return 1;
                }
            }
        }

        if (!StartServerBackground(appDir))
        {
            ShowError(
                "Failed to launch the Job Radar server process.\n\n" +
                "Check " + Path.Combine(dataDir, "server.log") + " for details."
            );
            return 1;
        }

        // Wait up to 20 seconds for /api/health
        for (int i = 0; i < 40; i++)
        {
            Thread.Sleep(500);
            if (IsServerReady(healthUrl))
            {
                if (openBrowser) OpenUrl(url);
                return 0;
            }
        }

        ShowError(
            "Job Radar did not respond on " + url + " within 20 seconds.\n\n" +
            "Check " + Path.Combine(dataDir, "server.log") + " for details."
        );
        return 1;
    }

    private static int ReadPortFromEnv(string envPath)
    {
        if (!File.Exists(envPath)) return DefaultPort;
        try
        {
            foreach (string rawLine in File.ReadAllLines(envPath))
            {
                string line = rawLine.Trim();
                if (line.Length == 0 || line.StartsWith("#")) continue;
                int eq = line.IndexOf('=');
                if (eq <= 0) continue;
                string key = line.Substring(0, eq).Trim();
                if (!string.Equals(key, "PORT", StringComparison.Ordinal)) continue;
                string val = line.Substring(eq + 1).Trim();
                int hash = val.IndexOf('#');
                if (hash >= 0) val = val.Substring(0, hash).Trim();
                val = val.Trim('"', '\'');
                int parsed;
                if (int.TryParse(val, out parsed) && parsed >= 1 && parsed <= 65535)
                {
                    return parsed;
                }
            }
        }
        catch
        {
            // Fall back to default port if .env cannot be read
        }
        return DefaultPort;
    }

    private static bool IsServerReady(string healthUrl)
    {
        try
        {
            HttpWebRequest req = (HttpWebRequest)WebRequest.Create(healthUrl);
            req.Method = "GET";
            req.Timeout = 500;
            req.ReadWriteTimeout = 500;
            req.Proxy = null;
            using (HttpWebResponse res = (HttpWebResponse)req.GetResponse())
            {
                return res.StatusCode == HttpStatusCode.OK;
            }
        }
        catch
        {
            return false;
        }
    }

    private static bool CheckNodeAndNpm(string appDir, out string error)
    {
        string nodeOut = RunHiddenCapture(appDir, "node -v");
        if (string.IsNullOrEmpty(nodeOut))
        {
            error =
                "Node.js " + MinNodeMajor + "+ is required to run Job Radar, but 'node' was not found.\n\n" +
                "Easy install options:\n" +
                "1. Download Node.js 24+ from https://nodejs.org\n" +
                "2. Or run in PowerShell: winget install OpenJS.NodeJS\n\n" +
                "After installing, double-click Job Radar.exe again.";
            return false;
        }

        Match m = Regex.Match(nodeOut, @"v?(\d+)\.");
        int major;
        if (!m.Success || !int.TryParse(m.Groups[1].Value, out major) || major < MinNodeMajor)
        {
            error =
                "Job Radar requires Node.js " + MinNodeMajor + "+ (detected: " + nodeOut.Trim() + ").\n\n" +
                "Please update Node.js from https://nodejs.org (or run: winget install OpenJS.NodeJS) " +
                "and double-click Job Radar.exe again.";
            return false;
        }

        string npmOut = RunHiddenCapture(appDir, "npm --version");
        if (string.IsNullOrEmpty(npmOut))
        {
            error =
                "npm was not found on PATH.\n\n" +
                "Reinstall Node.js " + MinNodeMajor + "+ from https://nodejs.org (with npm included) " +
                "and double-click Job Radar.exe again.";
            return false;
        }

        error = null;
        return true;
    }

    private static string RunHiddenCapture(string workingDir, string command)
    {
        try
        {
            ProcessStartInfo psi = new ProcessStartInfo("cmd.exe", "/c " + command);
            psi.WorkingDirectory = workingDir;
            psi.UseShellExecute = false;
            psi.CreateNoWindow = true;
            psi.RedirectStandardOutput = true;
            psi.RedirectStandardError = true;
            using (Process proc = Process.Start(psi))
            {
                if (proc == null) return null;
                string stdout = proc.StandardOutput.ReadToEnd();
                if (!proc.WaitForExit(5000))
                {
                    try { proc.Kill(); } catch { }
                    return null;
                }
                return proc.ExitCode == 0 ? stdout.Trim() : null;
            }
        }
        catch
        {
            return null;
        }
    }

    private static bool NeedsNpmInstall(string appDir)
    {
        string nodeModules = Path.Combine(appDir, "node_modules");
        if (!Directory.Exists(nodeModules)) return true;
        string binDir = Path.Combine(nodeModules, ".bin");
        return !File.Exists(Path.Combine(binDir, "tsx.cmd")) ||
               !File.Exists(Path.Combine(binDir, "vite.cmd"));
    }

    private static bool NeedsWebBuild(string appDir)
    {
        string distIndex = Path.Combine(appDir, "dist", "web", "index.html");
        if (!File.Exists(distIndex)) return true;

        DateTime distTime = File.GetLastWriteTimeUtc(distIndex);

        string[] rootFiles = { "index.html", "package.json", "vite.config.ts", "tsconfig.json" };
        foreach (string rel in rootFiles)
        {
            string full = Path.Combine(appDir, rel);
            if (File.Exists(full) && File.GetLastWriteTimeUtc(full) > distTime)
            {
                return true;
            }
        }

        string[] watchDirs =
        {
            Path.Combine(appDir, "src", "web"),
            Path.Combine(appDir, "src", "shared"),
        };
        foreach (string dir in watchDirs)
        {
            if (!Directory.Exists(dir)) continue;
            foreach (string file in Directory.GetFiles(dir, "*", SearchOption.AllDirectories))
            {
                if (File.GetLastWriteTimeUtc(file) > distTime)
                {
                    return true;
                }
            }
        }

        return false;
    }

    private static int RunVisibleSetupCommand(string appDir, string banner, string npmCommand, bool appendLog)
    {
        try
        {
            string teeFlag = appendLog ? " -Append" : "";
            string psScript =
                "$Host.UI.RawUI.WindowTitle = 'Job Radar - Setup'; " +
                "Write-Host '" + banner.Replace("'", "''") + "' -ForegroundColor Cyan; " +
                "cmd /c '" + npmCommand + " 2>&1' | Tee-Object -FilePath 'data\\build.log'" + teeFlag + "; " +
                "exit $LASTEXITCODE";

            ProcessStartInfo psi = new ProcessStartInfo("powershell.exe", "-NoProfile -Command \"" + psScript + "\"");
            psi.WorkingDirectory = appDir;
            psi.UseShellExecute = false;
            psi.CreateNoWindow = false;
            using (Process proc = Process.Start(psi))
            {
                if (proc == null) return 1;
                proc.WaitForExit();
                return proc.ExitCode;
            }
        }
        catch
        {
            return 1;
        }
    }

    private static bool StartServerBackground(string appDir)
    {
        try
        {
            ProcessStartInfo psi = new ProcessStartInfo("cmd.exe", "/c npm start > \"data\\server.log\" 2>&1");
            psi.WorkingDirectory = appDir;
            psi.UseShellExecute = false;
            psi.CreateNoWindow = true;
            psi.WindowStyle = ProcessWindowStyle.Hidden;
            return Process.Start(psi) != null;
        }
        catch
        {
            return false;
        }
    }

    private static void OpenUrl(string url)
    {
        try
        {
            Process.Start(new ProcessStartInfo(url) { UseShellExecute = true });
        }
        catch
        {
            ShowError("Job Radar is running at " + url + ", but the browser could not be opened automatically.");
        }
    }

    private static void ShowError(string message)
    {
        MessageBox.Show(message, "Job Radar", MessageBoxButtons.OK, MessageBoxIcon.Warning);
    }
}
