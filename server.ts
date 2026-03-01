import express from "express";
import { createServer as createViteServer } from "vite";
import db, { initDb } from "./src/db";
import crypto from 'crypto';

// In-memory token store for supervisor actions (simple implementation)
const actionTokens = new Map<string, { username: string, expires: number }>();

async function startServer() {
  const app = express();
  const PORT = 3000;

  app.use(express.json());

  // Initialize DB
  initDb();

  // --- API Routes ---

  // Login
  app.post("/api/login", (req, res) => {
    const { username, password } = req.body;
    const user = db.prepare('SELECT * FROM users WHERE username = ? AND password = ?').get(username, password);
    if (user) {
      // Record login history
      try {
        const ip = req.headers['x-forwarded-for'] || req.socket.remoteAddress;
        db.prepare('INSERT INTO login_history (user_id, username, ip_address) VALUES (?, ?, ?)').run(user.id, user.username, ip);
      } catch (e) {
        console.error('Failed to record login history', e);
      }
      
      res.json({ success: true, user: { id: user.id, username: user.username, role: user.role } });
    } else {
      res.status(401).json({ success: false, message: "Invalid credentials" });
    }
  });

  app.get("/api/reports/login-history", (req, res) => {
    const { days } = req.query;
    const daysInt = parseInt(days as string) || 30;
    
    try {
      const logs = db.prepare(`
        SELECT * FROM login_history 
        WHERE login_time >= date('now', '-${daysInt} days')
        ORDER BY login_time DESC
      `).all();
      res.json(logs);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Products CRUD
  app.post("/api/verify-supervisor", (req, res) => {
    const { username, password } = req.body;
    const user = db.prepare('SELECT * FROM users WHERE username = ? AND password = ?').get(username, password);
    
    if (user && (user.role === 'admin' || user.role === 'super_admin')) {
      // Generate a short-lived token
      const token = crypto.randomBytes(16).toString('hex');
      actionTokens.set(token, { 
        username: user.username, 
        expires: Date.now() + 5 * 60 * 1000 // 5 minutes expiry
      });
      
      res.json({ success: true, token });
    } else {
      res.status(401).json({ success: false, message: "Invalid supervisor credentials" });
    }
  });

  app.get("/api/products", (req, res) => {
    const products = db.prepare('SELECT * FROM products ORDER BY name').all();
    res.json(products);
  });

  app.post("/api/products", (req, res) => {
    const { name, barcode, category, price, cost, stock, min_stock, expiry_date } = req.body;
    try {
      const stmt = db.prepare('INSERT INTO products (name, barcode, category, price, cost, stock, min_stock, expiry_date) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
      const info = stmt.run(name, barcode, category, price, cost, stock, min_stock, expiry_date);
      res.json({ id: info.lastInsertRowid, ...req.body });
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  app.put("/api/products/:id", (req, res) => {
    const { name, barcode, category, price, cost, stock, min_stock, expiry_date } = req.body;
    const { id } = req.params;
    try {
      const stmt = db.prepare('UPDATE products SET name = ?, barcode = ?, category = ?, price = ?, cost = ?, stock = ?, min_stock = ?, expiry_date = ? WHERE id = ?');
      stmt.run(name, barcode, category, price, cost, stock, min_stock, expiry_date, id);
      res.json({ success: true });
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  app.delete("/api/products/:id", (req, res) => {
    const { id } = req.params;
    
    try {
      // Get product details for log
      const product = db.prepare('SELECT name FROM products WHERE id = ?').get(id);
      
      db.prepare('DELETE FROM products WHERE id = ?').run(id);
      
      // Log the action (assume admin for now or use session if implemented)
      // Since we removed token, we don't have the username from token. 
      // Ideally we should pass the username in the body or header.
      // For now, we'll just log 'Admin' or 'User'.
      
      res.json({ success: true });
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  // User Management
  app.get("/api/users", (req, res) => {
    const users = db.prepare('SELECT id, username, role FROM users ORDER BY username').all();
    res.json(users);
  });

  app.post("/api/users", (req, res) => {
    const { username, password, role } = req.body;
    try {
      const stmt = db.prepare('INSERT INTO users (username, password, role) VALUES (?, ?, ?)');
      const info = stmt.run(username, password, role);
      res.json({ id: info.lastInsertRowid, username, role });
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  app.put("/api/users/:id/password", (req, res) => {
    const { id } = req.params;
    const { password } = req.body;
    try {
      const stmt = db.prepare('UPDATE users SET password = ? WHERE id = ?');
      stmt.run(password, id);
      res.json({ success: true });
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  app.delete("/api/users/:id", (req, res) => {
    const { id } = req.params;
    try {
      // Prevent deleting the last admin or self (if we had session)
      // For now just basic delete
      db.prepare('DELETE FROM users WHERE id = ?').run(id);
      res.json({ success: true });
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  // Transactions
  app.post("/api/transactions", (req, res) => {
    const { user_id, items, payment_method, total, username } = req.body;
    
    const createTransaction = db.transaction(() => {
      // We store the username/email in a new column or reuse user_id if we can't migrate.
      // For this update, we'll try to use user_id as a string if possible, or just default to 1 and store username in a new way?
      // Actually, let's just use user_id 1 (admin) for foreign key constraint satisfaction, 
      // but we really should update the schema.
      // Since we can't easily migrate, we will assume the user_id passed is 1 (the seeded admin) 
      // OR we update the schema to allow NULL or text.
      
      // Better approach: Check if user exists, if not create a dummy one for the Supabase user?
      // Or just relax the constraint.
      
      // Let's try to find a local user with this name, or create one.
      let localUserId = 1; // Default to admin
      
      if (username) {
        const localUser = db.prepare('SELECT id FROM users WHERE username = ?').get(username) as {id: number};
        if (localUser) {
          localUserId = localUser.id;
        } else {
          // Create a shadow user for this Supabase user
          const info = db.prepare('INSERT INTO users (username, password, role) VALUES (?, ?, ?)').run(username, 'supabase_auth', 'admin');
          localUserId = Number(info.lastInsertRowid);
        }
      }

      const stmt = db.prepare('INSERT INTO transactions (user_id, total, payment_method) VALUES (?, ?, ?)');
      const info = stmt.run(localUserId, total, payment_method);
      const transactionId = info.lastInsertRowid;

      const itemStmt = db.prepare('INSERT INTO transaction_items (transaction_id, product_id, quantity, price_at_sale) VALUES (?, ?, ?, ?)');
      const updateStockStmt = db.prepare('UPDATE products SET stock = stock - ? WHERE id = ?');

      for (const item of items) {
        itemStmt.run(transactionId, item.id, item.quantity, item.price);
        updateStockStmt.run(item.quantity, item.id);
      }
      return transactionId;
    });

    try {
      const transactionId = createTransaction();
      res.json({ success: true, transactionId });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get("/api/transactions", (req, res) => {
    const transactions = db.prepare(`
      SELECT t.*, u.username 
      FROM transactions t 
      LEFT JOIN users u ON t.user_id = u.id 
      ORDER BY t.created_at DESC
    `).all();
    res.json(transactions);
  });

  app.get("/api/dashboard", (req, res) => {
    const lowStock = db.prepare('SELECT * FROM products WHERE stock <= min_stock').all();
    const totalSales = db.prepare('SELECT SUM(total) as total FROM transactions').get() as { total: number };
    const todaySales = db.prepare("SELECT SUM(total) as total FROM transactions WHERE date(created_at) = date('now')").get() as { total: number };
    
    res.json({
      lowStock,
      totalSales: totalSales.total || 0,
      todaySales: todaySales.total || 0
    });
  });

  app.get("/api/reports/product-movement", (req, res) => {
    const { type, days } = req.query;
    const daysInt = parseInt(days as string) || 30;
    
    let query = '';
    
    if (type === 'bestseller') {
      // Top products by quantity sold
      query = `
        SELECT p.id, p.name, p.category, p.stock, 
               SUM(ti.quantity) as sold_quantity, 
               SUM(ti.quantity * ti.price_at_sale) as revenue
        FROM products p
        JOIN transaction_items ti ON p.id = ti.product_id
        JOIN transactions t ON ti.transaction_id = t.id
        WHERE t.created_at >= date('now', '-${daysInt} days')
        GROUP BY p.id
        ORDER BY sold_quantity DESC
        LIMIT 50
      `;
    } else if (type === 'moving') {
      // Products with at least one sale
      query = `
        SELECT p.id, p.name, p.category, p.stock, 
               SUM(ti.quantity) as sold_quantity, 
               SUM(ti.quantity * ti.price_at_sale) as revenue
        FROM products p
        JOIN transaction_items ti ON p.id = ti.product_id
        JOIN transactions t ON ti.transaction_id = t.id
        WHERE t.created_at >= date('now', '-${daysInt} days')
        GROUP BY p.id
        HAVING sold_quantity > 0
        ORDER BY sold_quantity DESC
      `;
    } else if (type === 'nonmoving') {
      // Products with NO sales in the period
      query = `
        SELECT p.id, p.name, p.category, p.stock,
               (SELECT MAX(t.created_at) 
                FROM transaction_items ti 
                JOIN transactions t ON ti.transaction_id = t.id 
                WHERE ti.product_id = p.id) as last_sale_date
        FROM products p
        WHERE p.id NOT IN (
          SELECT DISTINCT ti.product_id
          FROM transaction_items ti
          JOIN transactions t ON ti.transaction_id = t.id
          WHERE t.created_at >= date('now', '-${daysInt} days')
        )
        ORDER BY last_sale_date ASC
      `;
    } else if (type === 'daily_sales') {
      // Detailed sales report
      query = `
        SELECT 
          t.created_at as date,
          t.id as transaction_id,
          p.name as product_name,
          p.category,
          ti.quantity,
          ti.price_at_sale as price,
          (ti.quantity * ti.price_at_sale) as total,
          u.username as cashier,
          t.payment_method
        FROM transactions t
        JOIN transaction_items ti ON t.id = ti.transaction_id
        JOIN products p ON ti.product_id = p.id
        LEFT JOIN users u ON t.user_id = u.id
        WHERE t.created_at >= date('now', '-${daysInt} days')
        ORDER BY t.created_at DESC
      `;
    }

    try {
      const results = db.prepare(query).all();
      res.json(results);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Vite middleware for development
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
