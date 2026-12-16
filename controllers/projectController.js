const Project = require('../models/Project');
const catchAsyncError = require('../middleware/catchAsyncError');
const ErrorHandler = require('../utils/ErrorHandler');
const { paginate } = require('../utils/pagination');
const { isConfigured: cloudinaryConfigured, uploadImage: uploadToCloudinary, deleteByUrl: deleteFromCloudinary } = require('../utils/cloudinary');

function getCoverFile(req) {
  return req.files?.coverImage?.[0] ?? null;
}

function getGalleryFiles(req) {
  return req.files?.images?.length ? [...req.files.images] : [];
}

async function uploadOneImage(file, req) {
  const base = `${req.protocol}://${req.get('host')}`;
  if (cloudinaryConfigured()) {
    if (!file.buffer) throw new Error('Missing file buffer for Cloudinary upload');
    return uploadToCloudinary(file.buffer, file.mimetype, 'pixal/projects');
  }
  return `${base}/uploads/images/${file.filename}`;
}

async function deleteUrls(urls) {
  for (const url of urls) {
    if (url) await deleteFromCloudinary(url).catch(() => {});
  }
}

function galleryUrls(project) {
  if (!project.images?.length) return [];
  return project.images.map((img) => img.url).filter(Boolean);
}

function coverUrls(project) {
  const urls = [];
  if (project.coverImageUrl) urls.push(project.coverImageUrl);
  if (project.imageUrl) urls.push(project.imageUrl);
  return urls;
}

function allImageUrls(project) {
  return [...coverUrls(project), ...galleryUrls(project)];
}

function parseJsonMaybe(value) {
  if (value == null || value === '') return null;
  if (typeof value !== 'string') return value;
  const t = value.trim();
  if (!t) return null;
  if (t.startsWith('[') || t.startsWith('{')) {
    try {
      return JSON.parse(t);
    } catch {
      return value;
    }
  }
  return value;
}

function parseStringArray(value, { max = 30, maxLen = 200 } = {}) {
  const parsed = parseJsonMaybe(value);
  let list = [];
  if (parsed == null) return undefined;
  if (Array.isArray(parsed)) {
    list = parsed.map((x) => String(x ?? '').trim()).filter(Boolean);
  } else if (typeof parsed === 'string') {
    list = parsed
      .split(/\n|,/)
      .map((s) => s.trim())
      .filter(Boolean);
  } else {
    return undefined;
  }
  return list.slice(0, max).map((s) => s.slice(0, maxLen));
}

function parseMetrics(value) {
  const parsed = parseJsonMaybe(value);
  if (parsed == null) return undefined;
  if (!Array.isArray(parsed)) return [];
  return parsed
    .map((m) => ({
      value: String(m?.value ?? '').trim().slice(0, 40),
      label: String(m?.label ?? '').trim().slice(0, 120),
    }))
    .filter((m) => m.value && m.label)
    .slice(0, 8);
}

function parseProcessSteps(value) {
  const parsed = parseJsonMaybe(value);
  if (parsed == null) return undefined;
  if (!Array.isArray(parsed)) return [];
  return parsed
    .map((s) => ({
      title: String(s?.title ?? '').trim().slice(0, 80),
      body: String(s?.body ?? '').trim().slice(0, 500),
    }))
    .filter((s) => s.title && s.body)
    .slice(0, 8);
}

function parseBool(value) {
  if (value == null || value === '') return undefined;
  const s = String(value).toLowerCase();
  if (['true', '1', 'yes'].includes(s)) return true;
  if (['false', '0', 'no'].includes(s)) return false;
  return undefined;
}

/** Pull portfolio fields from multipart body into a clean object. */
function pickProjectFields(body) {
  const out = {};
  if (body.name != null) out.name = String(body.name).trim();
  if (body.description != null) out.description = body.description;
  if (body.summary != null) out.summary = String(body.summary).trim();
  if (body.category != null && body.category !== '') out.category = String(body.category).trim();
  if (body.client != null) out.client = String(body.client).trim();
  if (body.duration != null) out.duration = String(body.duration).trim();
  if (body.teamSize != null) out.teamSize = String(body.teamSize).trim();
  if (body.status != null && body.status !== '') out.status = String(body.status).trim();
  if (body.liveDemoUrl != null) out.liveDemoUrl = String(body.liveDemoUrl).trim();
  if (body.websiteUrl != null) out.websiteUrl = String(body.websiteUrl).trim();
  if (body.solution != null) out.solution = String(body.solution).trim();

  const featured = parseBool(body.featured);
  if (featured !== undefined) out.featured = featured;

  const techStack = parseStringArray(body.techStack);
  if (techStack !== undefined) out.techStack = techStack;

  const features = parseStringArray(body.features, { max: 20, maxLen: 160 });
  if (features !== undefined) out.features = features;

  const problems = parseStringArray(body.problems, { max: 20, maxLen: 200 });
  if (problems !== undefined) out.problems = problems;

  const metrics = parseMetrics(body.metrics);
  if (metrics !== undefined) out.metrics = metrics;

  const processSteps = parseProcessSteps(body.processSteps);
  if (processSteps !== undefined) out.processSteps = processSteps;

  return out;
}

exports.createProject = catchAsyncError(async (req, res, next) => {
  const errors = [];
  if (!req.body.name || !req.body.name.trim()) {
    errors.push({ field: 'name', message: 'Project name is required' });
  } else if (req.body.name.trim().length < 3) {
    errors.push({ field: 'name', message: 'Project name must be at least 3 characters' });
  }

  if (errors.length > 0) {
    return res.status(400).json({
      success: false,
      message: 'Validation failed',
      errors
    });
  }

  try {
    const payload = pickProjectFields(req.body);

    const coverFile = getCoverFile(req);
    if (coverFile) {
      payload.coverImageUrl = await uploadOneImage(coverFile, req);
      payload.imageUrl = null;
    }

    const galleryFiles = getGalleryFiles(req);
    if (galleryFiles.length > 0) {
      const urls = [];
      for (const file of galleryFiles) {
        urls.push(await uploadOneImage(file, req));
      }
      payload.images = urls.map((url) => ({ url }));
    }

    const project = await Project.create(payload);

    return res.status(201).json({
      success: true,
      message: 'Project created successfully',
      data: { project },
    });
  } catch (error) {
    return next(error);
  }
});


exports.getProjects = catchAsyncError(async (req, res, next) => {
  const filters = {};
  if (req.query.category) {
    filters.category = String(req.query.category).trim();
  }
  if (req.query.featured === 'true' || req.query.featured === '1') {
    filters.featured = true;
  }

  const result = await paginate(Project, req, ['name', 'description', 'summary', 'category', 'client'], filters);

  res.status(200).json({
    success: true,
    message: 'Projects fetched successfully',
    data: { projects: result.data },
    pagination: result.pagination,
  });
});


exports.getProject = catchAsyncError(async (req, res, next) => {
  const project = await Project.findById(req.params.id);
  if (!project) return next(new ErrorHandler('Project not found', 404));
  res.status(200).json({
    success: true,
    message: 'Project fetched successfully',
    data: { project },
  });
});


exports.updateProject = catchAsyncError(async (req, res, next) => {
  let project = await Project.findById(req.params.id);
  if (!project) return next(new ErrorHandler('Project not found', 404));

  const payload = pickProjectFields(req.body);

  const coverFile = getCoverFile(req);
  if (coverFile) {
    await deleteUrls(coverUrls(project));
    payload.coverImageUrl = await uploadOneImage(coverFile, req);
    payload.imageUrl = null;
  } else if (String(req.body.removeCover || '').toLowerCase() === 'true') {
    await deleteUrls(coverUrls(project));
    payload.coverImageUrl = null;
    payload.imageUrl = null;
  }

  const galleryFiles = getGalleryFiles(req);
  let retained;
  if (req.body.retainedGallery !== undefined) {
    try {
      retained = typeof req.body.retainedGallery === 'string'
        ? JSON.parse(req.body.retainedGallery)
        : req.body.retainedGallery;
      if (!Array.isArray(retained)) retained = undefined;
    } catch {
      retained = undefined;
    }
  }

  if (galleryFiles.length > 0 || retained !== undefined) {
    const keep = (retained ?? galleryUrls(project)).map(String).filter(Boolean);
    const keepSet = new Set(keep);
    const removed = galleryUrls(project).filter((u) => !keepSet.has(u));
    await deleteUrls(removed);

    const newUrls = [];
    for (const file of galleryFiles) {
      newUrls.push(await uploadOneImage(file, req));
    }
    payload.images = [...keep, ...newUrls].slice(0, 10).map((url) => ({ url }));
  }

  project = await Project.findByIdAndUpdate(req.params.id, payload, {
    new: true,
    runValidators: true,
  });

  res.status(200).json({
    success: true,
    message: 'Project updated successfully',
    data: { project },
  });
});


exports.deleteProject = catchAsyncError(async (req, res, next) => {
  const project = await Project.findById(req.params.id);
  if (!project) return next(new ErrorHandler('Project not found', 404));

  await deleteUrls(allImageUrls(project));
  await Project.findByIdAndDelete(req.params.id);

  res.status(200).json({
    success: true,
    message: 'Project deleted successfully',
    data: null,
  });
});
