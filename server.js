const express = require('express');
const session = require('express-session');
const bcrypt = require('bcryptjs');
const { Sequelize, DataTypes, Op } = require('sequelize');
const path = require('path');

const app = express();

// 1. Database Setup (SQLite)
const sequelize = new Sequelize({
    dialect: 'sqlite',
    storage: './database.sqlite',
    logging: false
});

// Define Models (Tables)
const User = sequelize.define('User', {
    username: { type: DataTypes.STRING, unique: true, allowNull: false },
    password: { type: DataTypes.STRING, allowNull: false }
});

const Product = sequelize.define('Product', {
    name: DataTypes.STRING,
    price: DataTypes.FLOAT,
    description: DataTypes.TEXT,
    image: DataTypes.STRING
});

// Fixed: Single unified Order model to track purchases properly
const Order = sequelize.define('Order', {
    productName: { type: DataTypes.STRING, allowNull: false },
    price: { type: DataTypes.FLOAT, allowNull: false },
    paymentMethod: { type: DataTypes.STRING, allowNull: false },
    purchaseDate: { type: DataTypes.DATE, defaultValue: Sequelize.NOW }
});

// Middleware
app.use(express.urlencoded({ extended: true }));
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));
app.set('view engine', 'ejs');

app.use(session({
    secret: 'super-secret-key',
    resave: false,
    saveUninitialized: true
}));

// Context Middleware (passes user & cart count to all views)
app.use((req, res, next) => {
    res.locals.user = req.session.user || null;
    res.locals.cartCount = req.session.cart ? req.session.cart.reduce((sum, item) => sum + item.qty, 0) : 0;
    next();
});

// 2. Routes

// Home Route - Supports Live Product Searching
app.get('/', async (req, res) => {
    const searchQuery = req.query.search || '';
    let products;

    try {
        if (searchQuery) {
            products = await Product.findAll({
                where: {
                    name: {
                        [Op.like]: `%${searchQuery}%`
                    }
                }
            });
        } else {
            products = await Product.findAll();
        }

        res.render('index', {
            user: req.session.user || null,
            products: products,
            cartCount: req.session.cart ? req.session.cart.reduce((sum, item) => sum + item.qty, 0) : 0,
            searchQuery: searchQuery
        });
    } catch (err) {
        console.error(err);
        res.status(500).send("Error loading products.");
    }
});

// Product Detail Page
app.get('/product/:id', async (req, res) => {
    const product = await Product.findByPk(req.params.id);
    if (!product) return res.redirect('/');
    res.render('product', { product });
});

// Auth Routes
app.get('/register', (req, res) => res.render('register', { error: null }));
app.post('/register', async (req, res) => {
    try {
        const hashedPassword = await bcrypt.hash(req.body.password, 10);
        await User.create({ username: req.body.username, password: hashedPassword });
        res.redirect('/login');
    } catch (err) {
        res.render('register', { error: 'Username already exists.' });
    }
});

app.get('/login', (req, res) => res.render('login', { error: null }));
app.post('/login', async (req, res) => {
    const user = await User.findOne({ where: { username: req.body.username } });
    if (user && await bcrypt.compare(req.body.password, user.password)) {
        req.session.user = user;
        res.redirect('/');
    } else {
        res.render('login', { error: 'Invalid username or password.' });
    }
});

app.get('/logout', (req, res) => {
    req.session.destroy();
    res.redirect('/');
});

// Cart Routes
app.get('/cart', (req, res) => {
    const cart = req.session.cart || [];
    const total = cart.reduce((sum, item) => sum + (item.price * item.qty), 0);
    res.render('cart', { cart, total });
});

app.post('/cart/add/:id', async (req, res) => {
    if (!req.session.cart) req.session.cart = [];
    const productId = parseInt(req.params.id);
    const product = await Product.findByPk(productId);
    
    const existingItem = req.session.cart.find(item => item.id === productId);
    if (existingItem) {
        existingItem.qty += 1;
    } else {
        req.session.cart.push({ id: product.id, name: product.name, price: product.price, qty: 1 });
    }
    res.redirect('/');
});

// GET - Render the checkout / payment page
app.get('/checkout', (req, res) => {
    const singleProduct = req.query.prodName ? {
        name: req.query.prodName,
        price: parseFloat(req.query.prodPrice)
    } : null;

    let total = 0;
    if (singleProduct) {
        total = singleProduct.price;
    } else if (req.session.cart) {
        total = req.session.cart.reduce((sum, item) => sum + (item.price * item.qty), 0);
    }

    res.render('checkout', { 
        user: req.session.user || null, 
        cartCount: req.session.cart ? req.session.cart.reduce((sum, item) => sum + item.qty, 0) : 0,
        singleProduct,
        total
    });
});

// POST - Process payment and save items into Order history database
app.post('/place-order', async (req, res) => {
    const paymentMethod = req.body.paymentMethod || 'COD';
    const cart = req.session.cart || [];

    try {
        if (cart.length > 0) {
            for (const item of cart) {
                await Order.create({
                    productName: item.name,
                    price: item.price * item.qty,
                    paymentMethod: paymentMethod
                });
            }
        } else if (req.body.singleProdName) {
            await Order.create({
                productName: req.body.singleProdName,
                price: parseFloat(req.body.singleProdPrice),
                paymentMethod: paymentMethod
            });
        }

        // Clear the cart session since purchase went through successfully
        req.session.cart = [];

        res.send(`
            <div style="font-family: sans-serif; text-align: center; margin-top: 100px;">
                <h2 style="color: #388e3c;">🎉 Order Placed Successfully!</h2>
                <p>Thank you for shopping with Shopeasyy. Your payment via <strong>${paymentMethod.toUpperCase()}</strong> was processed.</p>
                <div style="margin-top: 25px; display: flex; justify-content: center; gap: 15px;">
                    <a href="/" style="background: #2874f0; color: white; padding: 12px 20px; text-decoration: none; border-radius: 4px; font-weight: bold;">Continue Shopping</a>
                    <a href="/orders" style="background: #fb641b; color: white; padding: 12px 20px; text-decoration: none; border-radius: 4px; font-weight: bold;">View My Orders</a>
                </div>
            </div>
        `);
    } catch (err) {
        console.error(err);
        res.status(500).send("Error saving your order transaction details.");
    }
});

// GET - Render user personal purchases overview logs panel
app.get('/orders', async (req, res) => {
    try {
        const orders = await Order.findAll({ order: [['purchaseDate', 'DESC']] });
        res.render('orders', { orders });
    } catch (err) {
        console.error(err);
        res.status(500).send("Error accessing purchase records data layers.");
    }
});

// Sync Database and Seed 6 Premium Products with Alter option to safely update tables
sequelize.sync({ alter: true }).then(async () => {
    const count = await Product.count();
    if (count === 0) {
        await Product.bulkCreate([
            { 
                name: 'Wireless Noise-Canceling Headphones', 
                price: 99.99, 
                description: 'Experience immersive, high-fidelity sound with advanced active noise cancellation. Features ultra-soft memory foam earcups and up to 40 hours of continuous wireless battery life.', 
                image: 'https://images.unsplash.com/photo-1505740420928-5e560c06d30e?w=500&q=80' 
            },
            { 
                name: 'Minimalist Smart Watch', 
                price: 149.99, 
                description: 'Stay connected on the go. Tracks your continuous heart rate, sleep quality, daily steps, and delivers smartphone notifications directly to your wrist with an elegant AMOLED display.', 
                image: 'https://images.unsplash.com/photo-1523275335684-37898b6baf30?w=500&q=80' 
            },
            { 
                name: 'RGB Mechanical Gaming Keyboard', 
                price: 79.99, 
                description: 'Upgrade your typing and gaming setups. Equipped with tactile blue mechanical switches, a durable aluminum frame, and completely customizable per-key dynamic RGB backlighting.', 
                image: 'https://images.unsplash.com/photo-1587829741301-dc798b83add3?w=500&q=80' 
            },
            { 
                name: 'Premium Leather Backpack', 
                price: 59.99, 
                description: 'Elegant and durable water-resistant travel backpack. Complete with a fully padded 15.6-inch laptop compartment, hidden anti-theft pockets, and premium metal zippers.', 
                image: 'https://images.unsplash.com/photo-1548036328-c9fa89d128fa?w=500&q=80' 
            },
            { 
                name: '4K Ultra-HD Action Camera', 
                price: 119.99, 
                description: 'Capture your adventures in stunning crisp detail. Waterproof up to 30 meters down with its rugged external case, built-in advanced stabilization logic, and an ultra-wide angle lens.', 
                image: 'https://images.unsplash.com/photo-1526170375885-4d8ecf77b99f?w=500&q=80' 
            },
            { 
                name: 'Ergonomic Wireless Mouse', 
                price: 34.99, 
                description: 'Designed for all-day comfort. Reduces wrist strain with a contoured natural grip shape, silent clicking mechanisms, and adjustable DPI settings for flawless precision tracking.', 
                image: 'https://images.unsplash.com/photo-1615663245857-ac93bb7c39e7?w=500&q=80' 
            }
        ]);
    }
    app.listen(3000, () => console.log('Server running at http://localhost:3000'));
});