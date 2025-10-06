const db = require('../databases/db');

const createPost = (req, res) => {
  const { title, content, categories } = req.body;
  const authorId = req.user.id;

  if (!title || !content) {
    return res.status(400).json({ message: 'Title і content обов\'язкові' });
  }

  const insertPostQuery = `
    INSERT INTO posts (author_id, title, content, status)
    VALUES (?, ?, ?, 'active')
  `;

  db.query(insertPostQuery, [authorId, title, content], (err, result) => {
    if (err) {
      console.error(err);
      return res.status(500).json({ message: 'Помилка при створенні поста' });
    }

    const postId = result.insertId;

    if (Array.isArray(categories) && categories.length > 0) {
      const values = categories.map(catId => [postId, catId]);
      const insertCategoriesQuery = 'INSERT INTO post_categories (post_id, category_id) VALUES ?';
      db.query(insertCategoriesQuery, [values], err => {
        if (err) console.error(err);
      });
    }

    res.status(201).json({ message: 'Пост створено', postId });
  });
};

const getPosts = (req, res) => {
  let { category, status, author, sort, page = 1, limit = 10 } = req.query;
  page = parseInt(page);
  limit = parseInt(limit);
  const offset = (page - 1) * limit;

  let filters = [];
  let params = [];

  if (status) {
    filters.push('posts.status = ?');
    params.push(status);
  }

  if (author) {
    filters.push('posts.author_id = ?');
    params.push(author);
  }

  let categoryJoin = '';
  if (category) {
    categoryJoin = 'JOIN post_categories pc ON posts.id = pc.post_id';
    filters.push('pc.category_id = ?');
    params.push(category);
  }

  let whereClause = filters.length ? `WHERE ${filters.join(' AND ')}` : '';

  let orderClause = 'ORDER BY posts.created_at DESC';
  if (sort === 'date_asc') orderClause = 'ORDER BY posts.created_at ASC';
  if (sort === 'likes_desc') orderClause = 'ORDER BY COALESCE(likes_count, 0) DESC';
  if (sort === 'likes_asc') orderClause = 'ORDER BY COALESCE(likes_count, 0) ASC';

  const query = `
    SELECT posts.id, posts.title, posts.content, posts.status, posts.author_id,
      users.login AS author_login,
      COUNT(l.id) AS likes_count
    FROM posts
    LEFT JOIN users ON posts.author_id = users.id
    LEFT JOIN likes l ON l.post_id = posts.id AND l.type='like'
    ${categoryJoin}
    ${whereClause}
    GROUP BY posts.id
    ${orderClause}
    LIMIT ? OFFSET ?
  `;

  params.push(limit, offset);

  db.query(query, params, (err, results) => {
    if (err) return res.status(500).json({ message: 'Помилка при отриманні постів' });
    res.json(results);
  });
};

const getPostById = (req, res) => {
  const postId = parseInt(req.params.id, 10);
  const user = req.user;

  const postQuery = `
    SELECT p.id, p.title, p.content, p.status, p.created_at, p.author_id, u.full_name AS author
    FROM posts p
    JOIN users u ON p.author_id = u.id
    WHERE p.id = ?
  `;

  db.query(postQuery, [postId], (err, posts) => {
    if (err) return res.status(500).json({ message: err.message });
    if (posts.length === 0) return res.status(404).json({ message: 'Пост не знайдено' });

    const post = posts[0];

    if (post.status === 'inactive') {
      if (!user || (user.role !== 'admin' && user.id !== post.author_id)) {
        return res.status(403).json({ message: 'Пост приховано' });
      }
    }

    const catQuery = `
      SELECT c.id, c.title
      FROM post_categories pc
      JOIN categories c ON pc.category_id = c.id
      WHERE pc.post_id = ?
    `;
    db.query(catQuery, [postId], (err2, categories) => {
      if (err2) return res.status(500).json({ message: err2.message });

      post.categories = categories;

      const likesQuery = `
        SELECT author_id AS user_id, type
        FROM likes
        WHERE post_id = ?
      `;
      db.query(likesQuery, [postId], (err3, likes) => {
        if (err3) return res.status(500).json({ message: err3.message });
        post.likes = likes;

        const commentsQuery = `
          SELECT c.id, c.content, c.status, c.created_at, u.full_name AS author
          FROM comments c
          JOIN users u ON c.author_id = u.id
          WHERE c.post_id = ?
          ORDER BY c.created_at ASC
        `;
        db.query(commentsQuery, [postId], (err4, comments) => {
          if (err4) return res.status(500).json({ message: err4.message });

          post.comments = comments;
          res.json(post);
        });
      });
    });
  });
};

const updatePost = (req, res) => {
  const postId = parseInt(req.params.id, 10);
  const user = req.user;
  const { title, content, categories, status } = req.body;

  const checkQuery = 'SELECT * FROM posts WHERE id = ?';
  db.query(checkQuery, [postId], (err, results) => {
    if (err) return res.status(500).json({ message: err.message });
    if (results.length === 0) return res.status(404).json({ message: 'Пост не знайдено' });

    const post = results[0];

    if (user.role !== 'admin' && user.id !== post.author_id) {
      return res.status(403).json({ message: 'Немає доступу' });
    }

    let updateFields = [];
    let updateValues = [];

    if (user.role === 'admin') {
      if (status && ['active','inactive'].includes(status)) {
        updateFields.push('status = ?');
        updateValues.push(status);
      } else {
        return res.status(400).json({ message: 'Адмін може міняти тільки статус (active/inactive)' });
      }
    } else {
      if (title) {
        updateFields.push('title = ?');
        updateValues.push(title);
      }
      if (content) {
        updateFields.push('content = ?');
        updateValues.push(content);
      }
    }

    if (updateFields.length === 0) {
      return res.status(400).json({ message: 'Немає даних для оновлення' });
    }

    updateValues.push(postId);
    const updateQuery = `UPDATE posts SET ${updateFields.join(', ')} WHERE id = ?`;

    db.query(updateQuery, updateValues, (err2) => {
      if (err2) return res.status(500).json({ message: err2.message });

      if (user.role !== 'admin' && Array.isArray(categories)) {
        const deleteQuery = 'DELETE FROM post_categories WHERE post_id = ?';
        db.query(deleteQuery, [postId], (err3) => {
          if (err3) return res.status(500).json({ message: err3.message });

          if (categories.length > 0) {
            const insertQuery = 'INSERT INTO post_categories (post_id, category_id) VALUES ?';
            const values = categories.map(catId => [postId, catId]);
            db.query(insertQuery, [values], (err4) => {
              if (err4) return res.status(500).json({ message: err4.message });
              return res.json({ message: 'Пост оновлено' });
            });
          } else {
            return res.json({ message: 'Пост оновлено' });
          }
        });
      } else {
        return res.json({ message: 'Пост оновлено' });
      }
    });
  });
};

const deletePost = (req, res) => {
  const postId = parseInt(req.params.id, 10);
  const userId = req.user.id;
  const userRole = req.user.role;

  db.query('SELECT * FROM posts WHERE id = ?', [postId], (err, results) => {
    if (err) return res.status(500).json({ message: 'Помилка сервера' });
    if (results.length === 0) return res.status(404).json({ message: 'Пост не знайдено' });

    const post = results[0];

    if (post.author_id !== userId && userRole !== 'admin') {
      return res.status(403).json({ message: 'Немає прав для видалення поста' });
    }

    db.query('DELETE FROM posts WHERE id = ?', [postId], (err2) => {
      if (err2) return res.status(500).json({ message: 'Помилка при видаленні поста' });
      res.json({ message: 'Пост видалено' });
    });
  });
};

const toggleLockPost = (req, res) => {
  const postId = req.params.id;
  const userId = req.user.id;
  const role = req.user.role;
  const { locked } = req.body;

  const checkQuery = 'SELECT author_id FROM posts WHERE id = ?';
  db.query(checkQuery, [postId], (err, results) => {
    if (err) {
      console.error(err);
      return res.status(500).json({ message: 'Помилка при перевірці поста' });
    }
    if (results.length === 0) {
      return res.status(404).json({ message: 'Пост не знайдено' });
    }

    const post = results[0];
    if (role !== 'admin' && post.author_id !== userId) {
      return res.status(403).json({ message: 'Доступ заборонено' });
    }

    const updateQuery = 'UPDATE posts SET locked = ? WHERE id = ?';
    db.query(updateQuery, [locked, postId], (err) => {
      if (err) {
        console.error(err);
        return res.status(500).json({ message: 'Помилка при оновленні поста' });
      }
      res.json({ message: locked ? 'Пост закрито для коментарів' : 'Пост знову відкрито' });
    });
  });
};

module.exports = { createPost, getPosts, getPostById, updatePost, deletePost, toggleLockPost };
