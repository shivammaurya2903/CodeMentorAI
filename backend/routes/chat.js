const express = require("express");
const router = express.Router();
const { chatWithAI } = require("../services/aiService");
const { repositoryIndexer } = require("../services/repository/repositoryIndexer");
const { AppError, asyncHandler } = require("../utils/errorHandler");

router.post("/", asyncHandler(async (req, res) => {
  const { message, scope = 'file', repo } = req.body;

  if (!message || typeof message !== "string") {
    throw new AppError("Valid message is required", 400, "VALIDATION_ERROR");
  }

  const index = repo ? repositoryIndexer.getRepositoryIndex(repo) : null;
  if (scope === 'indexed_repo' && !index) {
    throw new AppError("Repository must be indexed before using repository context", 400, "REPOSITORY_NOT_INDEXED");
  }

  const useFileContext = scope === 'file' || scope === 'current_file';
  const useRepositoryContext = scope === 'indexed_repo';

  const response = await chatWithAI({
    message,
    code: useFileContext ? (req.body.code || req.body.context) : '',
    language: req.body.language || 'javascript',
    history: req.body.history || [],
    mode: req.body.mode || 'general',
    scope,
    repoContext: scope === 'no_context' ? null : req.body.repoContext,
    currentFilePath: req.body.currentFilePath || '',
    selectedFiles: req.body.selectedFiles || [],
    index: useRepositoryContext ? index : null,
  });

  res.json(response);
}));

router.options("/", (req, res) => {
  res.sendStatus(200);
});

module.exports = router;
