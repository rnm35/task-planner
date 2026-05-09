-- phpMyAdmin SQL Dump
-- version 5.2.1
-- https://www.phpmyadmin.net/
--
-- Host: 127.0.0.1
-- Generation Time: May 01, 2024 at 07:56 AM
-- Server version: 10.4.28-MariaDB
-- PHP Version: 8.0.28

SET SQL_MODE = "NO_AUTO_VALUE_ON_ZERO";
START TRANSACTION;
SET time_zone = "+00:00";


/*!40101 SET @OLD_CHARACTER_SET_CLIENT=@@CHARACTER_SET_CLIENT */;
/*!40101 SET @OLD_CHARACTER_SET_RESULTS=@@CHARACTER_SET_RESULTS */;
/*!40101 SET @OLD_COLLATION_CONNECTION=@@COLLATION_CONNECTION */;
/*!40101 SET NAMES utf8mb4 */;

--
-- Database: `taskplannerdb`
--

-- --------------------------------------------------------

--
-- Table structure for table `boards`
--

CREATE TABLE `boards` (
  `id` int(11) NOT NULL,
  `name` varchar(100) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

--
-- Dumping data for table `boards`
--

INSERT INTO `boards` (`id`, `name`) VALUES
(2, 'Web Development Board'),
(7, 'API Building Dashboard');

-- --------------------------------------------------------

--
-- Table structure for table `tasks`
--

CREATE TABLE `tasks` (
  `id` int(11) NOT NULL,
  `title` varchar(255) DEFAULT NULL,
  `description` text DEFAULT NULL,
  `status` enum('todo','inprogress','done') DEFAULT NULL,
  `priority` enum('low','medium','high') DEFAULT NULL,
  `dueDate` date DEFAULT NULL,
  `board_id` int(11) DEFAULT NULL,
  `createdAt` timestamp NOT NULL DEFAULT current_timestamp()
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

--
-- Dumping data for table `tasks`
--

INSERT INTO `tasks` (`id`, `title`, `description`, `status`, `priority`, `dueDate`, `board_id`, `createdAt`) VALUES
(23, 'Design Landing Page', 'Create a modern and responsive landing page design for the website.', 'todo', 'medium', '2024-05-15', 2, '2024-05-01 05:49:48'),
(24, 'Implement User Authentication', 'Implement user authentication using OAuth for secure access.', 'inprogress', 'high', '2024-05-16', 2, '2024-05-01 05:49:48'),
(25, 'Write API Documentation', 'Draft comprehensive documentation for the RESTful API endpoints.', 'done', 'low', '2024-05-17', 2, '2024-05-01 05:49:48'),
(26, 'Optimize Database Queries', 'Improve SQL queries to optimize database performance.', 'todo', 'medium', '2024-05-18', 2, '2024-05-01 05:49:48'),
(27, 'Refactor CSS Stylesheets', 'Refactor and organize CSS stylesheets for better maintainability.', 'inprogress', 'medium', '2024-05-19', 2, '2024-05-01 05:49:48'),
(28, 'Deploy Testing Environment', 'Set up a staging environment for testing new features and fixes.', 'done', 'high', '2024-05-20', 2, '2024-05-01 05:49:48'),
(29, 'Implement Task Scheduler', 'Integrate a task scheduler to automate routine background tasks.', 'todo', 'low', '2024-05-21', 2, '2024-05-01 05:49:48'),
(30, 'Enhance User Profile Page', 'Add new features and improve UI/UX of the user profile page.', 'inprogress', 'medium', '2024-05-22', 2, '2024-05-01 05:49:48'),
(31, 'Perform Security Audit', 'Conduct a comprehensive security audit to identify vulnerabilities.', 'done', 'high', '2024-05-23', 2, '2024-05-01 05:49:48'),
(32, 'Write Unit Tests', 'Develop unit tests to ensure code quality and prevent regressions.', 'todo', 'medium', '2024-05-24', 2, '2024-05-01 05:49:48'),
(33, 'Define API Endpoints', 'Define RESTful endpoints for the API according to project requirements.', 'todo', 'medium', '2024-06-15', 7, '2024-05-01 05:54:23'),
(34, 'Implement Authentication Middleware', 'Implement middleware for authentication and authorization.', 'inprogress', 'high', '2024-06-16', 7, '2024-05-01 05:54:23'),
(35, 'Write API Documentation', 'Create clear and detailed documentation for the API usage and endpoints.', 'done', 'low', '2024-06-17', 7, '2024-05-01 05:54:23'),
(36, 'Optimize Database Queries', 'Optimize SQL queries for improved performance and scalability.', 'todo', 'medium', '2024-06-18', 7, '2024-05-01 05:54:23'),
(37, 'Test API Endpoints', 'Write and execute test cases to validate API functionality and responses.', 'inprogress', 'medium', '2024-06-19', 7, '2024-05-01 05:54:23'),
(38, 'Implement Rate Limiting', 'Implement rate limiting to prevent abuse and ensure fair usage of the API.', 'done', 'high', '2024-06-20', 7, '2024-05-01 05:54:23'),
(39, 'Integrate Logging', 'Integrate logging mechanisms to track API usage and errors.', 'todo', 'low', '2024-06-21', 7, '2024-05-01 05:54:23'),
(40, 'Enhance Error Handling', 'Improve error handling to provide meaningful error responses.', 'inprogress', 'medium', '2024-06-22', 7, '2024-05-01 05:54:23'),
(41, 'Implement API Versioning', 'Implement versioning to manage changes and backward compatibility.', 'done', 'high', '2024-06-23', 7, '2024-05-01 05:54:23'),
(42, 'Perform Security Audit', 'Conduct a security audit to identify and address potential vulnerabilities.', 'todo', 'medium', '2024-06-24', 7, '2024-05-01 05:54:23');

--
-- Indexes for dumped tables
--

--
-- Indexes for table `boards`
--
ALTER TABLE `boards`
  ADD PRIMARY KEY (`id`);

--
-- Indexes for table `tasks`
--
ALTER TABLE `tasks`
  ADD PRIMARY KEY (`id`),
  ADD KEY `board_id` (`board_id`);

--
-- AUTO_INCREMENT for dumped tables
--

--
-- AUTO_INCREMENT for table `boards`
--
ALTER TABLE `boards`
  MODIFY `id` int(11) NOT NULL AUTO_INCREMENT, AUTO_INCREMENT=14;

--
-- AUTO_INCREMENT for table `tasks`
--
ALTER TABLE `tasks`
  MODIFY `id` int(11) NOT NULL AUTO_INCREMENT, AUTO_INCREMENT=43;

--
-- Constraints for dumped tables
--

--
-- Constraints for table `tasks`
--
ALTER TABLE `tasks`
  ADD CONSTRAINT `tasks_ibfk_1` FOREIGN KEY (`board_id`) REFERENCES `boards` (`id`) ON DELETE CASCADE;
COMMIT;

/*!40101 SET CHARACTER_SET_CLIENT=@OLD_CHARACTER_SET_CLIENT */;
/*!40101 SET CHARACTER_SET_RESULTS=@OLD_CHARACTER_SET_RESULTS */;
/*!40101 SET COLLATION_CONNECTION=@OLD_COLLATION_CONNECTION */;
