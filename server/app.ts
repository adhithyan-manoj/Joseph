import express, { Express, Request, Response } from 'express';
import multer from 'multer';
import {
  buildSamplePdfBuffer,
  deleteDocument,
  getDocumentDetail,
  hasDocument,
  ingestPdfDocument,
  listDocuments,
  queryDocumentRag,
  rehydrateDocument,
} from './rag.ts';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 25 * 1024 * 1024, // 25 MB max PDF size
  },
  fileFilter: (_req, file, cb) => {
    const isPdfMime = file.mimetype === 'application/pdf';
    const isPdfExt = file.originalname.toLowerCase().endsWith('.pdf');
    if (isPdfMime || isPdfExt) {
      cb(null, true);
    } else {
      cb(new Error('Only PDF files (.pdf) are supported.'));
    }
  },
});

function formatApiError(err: unknown): { status: number; message: string } {
  const rawMessage = err instanceof Error ? err.message : 'Unexpected server error.';
  if (rawMessage.includes('MISSING_GEMINI_API_KEY')) {
    return {
      status: 400,
      message:
        'GEMINI_API_KEY is not set on the server. Add GEMINI_API_KEY in your host environment variables (or Settings > Secrets) and redeploy.',
    };
  }
  if (
    rawMessage.includes('PERMISSION_DENIED') ||
    rawMessage.includes('API_KEY_INVALID')
  ) {
    return {
      status: 400,
      message: `Your Gemini API key was rejected by Google (${rawMessage}). Check that the key is valid and has no HTTP-referrer restrictions.`,
    };
  }
  if (rawMessage.includes('RESOURCE_EXHAUSTED') || rawMessage.includes('429')) {
    return {
      status: 429,
      message: 'Gemini API rate limit reached. Please wait a moment and try again.',
    };
  }
  if (
    rawMessage.includes('503') ||
    rawMessage.includes('UNAVAILABLE') ||
    rawMessage.includes('high demand')
  ) {
    return {
      status: 503,
      message:
        'The AI model is temporarily experiencing high demand. Please retry in a few seconds.',
    };
  }
  if (rawMessage === 'Document not found.') {
    return { status: 404, message: rawMessage };
  }
  return { status: 500, message: rawMessage };
}

export function createApiApp(): Express {
  const app = express();
  app.use(express.json({ limit: '4mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true });
  });

  app.get('/api/documents', (_req: Request, res: Response) => {
    res.json({ documents: listDocuments() });
  });

  app.get('/api/documents/:id', (req: Request, res: Response) => {
    const doc = getDocumentDetail(req.params.id);
    if (!doc) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }
    res.json({ document: doc });
  });

  app.post('/api/documents/upload', (req: Request, res: Response) => {
    upload.single('file')(req, res, async (uploadErr) => {
      if (uploadErr) {
        const message =
          uploadErr instanceof Error ? uploadErr.message : 'File upload failed.';
        res.status(400).json({ error: message });
        return;
      }

      if (!req.file) {
        res.status(400).json({ error: 'Please select a PDF file to upload.' });
        return;
      }

      try {
        const summary = await ingestPdfDocument(
          req.file.buffer,
          req.file.originalname,
          req.file.size
        );
        res.status(201).json({ document: summary });
      } catch (err) {
        const { status, message } = formatApiError(err);
        res.status(status).json({ error: message });
      }
    });
  });

  app.post('/api/documents/sample', async (_req: Request, res: Response) => {
    try {
      const sampleBuffer = buildSamplePdfBuffer();
      const summary = await ingestPdfDocument(
        sampleBuffer,
        'Northwind_Solar_Microgrid_2026_Brief.pdf',
        sampleBuffer.byteLength
      );
      res.status(201).json({ document: summary });
    } catch (err) {
      const { status, message } = formatApiError(err);
      res.status(status).json({ error: message });
    }
  });

  app.delete('/api/documents/:id', (req: Request, res: Response) => {
    const removed = deleteDocument(req.params.id);
    if (!removed) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }
    res.json({ deleted: true });
  });

  app.post('/api/documents/:id/ask', async (req: Request, res: Response) => {
    const { question, topK, history, fallbackDocument } = req.body as {
      question?: string;
      topK?: number;
      history?: Array<{ role: 'user' | 'assistant'; content: string }>;
      fallbackDocument?: {
        id: string;
        filename: string;
        sizeBytes: number;
        totalPages: number;
        createdAt: string;
        suggestedQuestions: string[];
        extractionMethod: 'text' | 'vision';
        chunks: Array<{
          id: string;
          pageNumber: number;
          chunkIndex: number;
          text: string;
          charCount: number;
        }>;
      };
    };

    if (!question || typeof question !== 'string' || question.trim().length === 0) {
      res.status(400).json({ error: 'Please enter a question.' });
      return;
    }

    try {
      if (
        !hasDocument(req.params.id) &&
        fallbackDocument &&
        fallbackDocument.id === req.params.id &&
        Array.isArray(fallbackDocument.chunks) &&
        fallbackDocument.chunks.length > 0
      ) {
        await rehydrateDocument(fallbackDocument);
      }

      const result = await queryDocumentRag({
        documentId: req.params.id,
        question: question.trim(),
        topK,
        history,
      });
      res.json(result);
    } catch (err) {
      const { status, message } = formatApiError(err);
      res.status(status).json({ error: message });
    }
  });

  return app;
}
