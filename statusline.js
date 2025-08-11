#!/usr/local/bin/node

const fs = require('fs');
const path = require('path');
const readline = require('readline');
const { execSync } = require('child_process');

// Constants
const COMPACTION_THRESHOLD = 200000 * 0.8

// Function to get git branch
function getGitBranch(cwd) {
  try {
    const branch = execSync('git branch --show-current', {
      cwd: cwd,
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'ignore']
    }).trim();
    return branch;
  } catch (e) {
    return '';
  }
}

// Read JSON from stdin
let input = '';
process.stdin.on('data', chunk => input += chunk);
process.stdin.on('end', async () => {
  try {
    const data = JSON.parse(input);

    // Extract values
    const model = data.model?.display_name || 'Unknown';
    const workingDir = data.workspace?.current_dir || data.cwd || '.';
    const currentDir = path.basename(workingDir);
    const sessionId = data.session_id || data.sessionId;
    const version = data.version || '';
    const gitBranch = data.gitBranch || getGitBranch(workingDir);

    // Calculate token usage for current session
    let tokenData = { input: 0, output: 0, total: 0 };

    if (sessionId) {
      // Find all transcript files
      const projectsDir = path.join(process.env.HOME, '.claude', 'projects');

      if (fs.existsSync(projectsDir)) {
        // Get all project directories
        const projectDirs = fs.readdirSync(projectsDir)
          .map(dir => path.join(projectsDir, dir))
          .filter(dir => fs.statSync(dir).isDirectory());

        // Search for the current session's transcript file
        for (const projectDir of projectDirs) {
          const transcriptFile = path.join(projectDir, `${sessionId}.jsonl`);

          if (fs.existsSync(transcriptFile)) {
            tokenData = await calculateTokensFromTranscript(transcriptFile);
            break;
          }
        }
      }
    }

    // Calculate percentage
    const percentage = Math.min(100, Math.round((tokenData.total / COMPACTION_THRESHOLD) * 100));

    // Format token displays
    const inputDisplay = formatTokenCount(tokenData.input);
    const outputDisplay = formatTokenCount(tokenData.output);
    const totalDisplay = formatTokenCount(tokenData.total);

    // Color coding for percentage
    let percentageColor = '\x1b[32m'; // Green
    if (percentage >= 70) percentageColor = '\x1b[33m'; // Yellow
    if (percentage >= 90) percentageColor = '\x1b[31m'; // Red

    // ANSI color codes
    const folderColor = '\x1b[38;5;39m'; // #00afff
    const branchColor = '\x1b[38;5;76m'; // #5fd700
    const inputColor = '\x1b[38;5;39m'; // #00afff
    const outputColor = '\x1b[38;5;204m'; // #ff528b
    const totalColor = '\x1b[38;5;141m'; // #ba52ff
    const resetColor = '\x1b[0m';

    // Build directory part with optional git branch
    const dirPart = gitBranch
      ? `${folderColor}${currentDir}${resetColor}${branchColor}(${gitBranch})${resetColor}`
      : `${folderColor}${currentDir}${resetColor}`;

    // Build status line with version at the end
    const statusLine = `${model} | ${dirPart} | ↓${inputColor}${inputDisplay}${resetColor} ↑${outputColor}${outputDisplay}${resetColor} =${totalColor}${totalDisplay}${resetColor} | ${percentageColor}${percentage}%\x1b[0m${version ? ` | v${version}` : ''}`;

    console.log(statusLine);
  } catch (error) {
    // Fallback status line on error
    console.log('[Error]  . | ↓     0 ↑     0 =     0 | 0%');
  }
});

async function calculateTokensFromTranscript(filePath) {
  return new Promise((resolve, reject) => {
    let lastUsage = null;

    const fileStream = fs.createReadStream(filePath);
    const rl = readline.createInterface({
      input: fileStream,
      crlfDelay: Infinity
    });

    rl.on('line', (line) => {
      try {
        const entry = JSON.parse(line);

        // Check if this is an assistant message with usage data
        if (entry.type === 'assistant' && entry.message?.usage) {
          lastUsage = entry.message.usage;
        }
      } catch (e) {
        // Skip invalid JSON lines
      }
    });

    rl.on('close', () => {
      if (lastUsage) {
        // Return an object with detailed token information
        const inputTokens = (lastUsage.input_tokens || 0) +
          (lastUsage.cache_creation_input_tokens || 0) +
          (lastUsage.cache_read_input_tokens || 0);
        const outputTokens = lastUsage.output_tokens || 0;
        const totalTokens = inputTokens + outputTokens;

        resolve({
          input: inputTokens,
          output: outputTokens,
          total: totalTokens
        });
      } else {
        resolve({ input: 0, output: 0, total: 0 });
      }
    });

    rl.on('error', (err) => {
      reject(err);
    });
  });
}

function formatTokenCount(tokens) {
  if (tokens >= 1000000) {
    return `${(tokens / 1000000).toFixed(1)}M`.padStart(6);
  } else if (tokens >= 1000) {
    return `${(tokens / 1000).toFixed(1)}K`.padStart(6);
  }
  return tokens.toString().padStart(6);
}